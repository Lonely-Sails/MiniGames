# -*- coding: utf-8 -*-
"""纯标准库 WebSocket 服务端。

实现 RFC 6455 的握手、文本帧收发、分片、Ping/Pong 与关闭帧。
只处理文本帧（小游戏协议用 JSON），二进制帧直接关闭。
"""
from __future__ import print_function

import base64
import hashlib
import json
import os
import struct
import threading

GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
OP_TEXT = 0x1
OP_CLOSE = 0x8
OP_PING = 0x9
OP_PONG = 0xA

# 单条（可分片）消息上限；小游戏协议远小于此值，超限直接关闭以限制内存占用。
MAX_MESSAGE = 1024 * 1024


def accept_key(key):
    """计算 Sec-WebSocket-Accept 响应值。"""
    digest = hashlib.sha1((key + GUID).encode('ascii')).hexdigest()
    return base64.b64encode(bytes.fromhex(digest)).decode('ascii')


def handshake(handler):
    """校验 Upgrade 请求并完成握手，失败返回 False。"""
    headers = handler.headers
    if headers.get('Upgrade', '').lower() != 'websocket':
        return False
    if headers.get('Connection', '').lower().find('upgrade') < 0:
        return False
    key = headers.get('Sec-WebSocket-Key')
    if not key or headers.get('Sec-WebSocket-Version') != '13':
        return False

    handler.send_response(101, 'Switching Protocols')
    handler.send_header('Upgrade', 'websocket')
    handler.send_header('Connection', 'Upgrade')
    handler.send_header('Sec-WebSocket-Accept', accept_key(key))
    handler.end_headers()
    return True


def read_exact(stream, count):
    """从 rfile 读满 count 字节，读不到就返回 None。"""
    chunks = []
    remaining = count
    while remaining:
        chunk = stream.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b''.join(chunks)


def recv_frame_ex(stream, max_size=65536):
    """读一帧，返回 (opcode, payload, fin)；连接断开返回 (None, None, False)。"""
    head = read_exact(stream, 2)
    if head is None:
        return None, None, False
    b1, b2 = head[0], head[1]
    opcode = b1 & 0x0F
    fin = bool(b1 & 0x80)
    masked = bool(b2 & 0x80)
    length = b2 & 0x7F

    # 控制帧（Ping/Pong/Close）不允许分片，负载也不能超过 125 字节。
    if (opcode & 0x08) and (not fin or length > 125):
        return OP_CLOSE, b'\x03\xea', True

    if length == 126:
        raw = read_exact(stream, 2)
        if raw is None:
            return None, None, False
        length = struct.unpack('!H', raw)[0]
    elif length == 127:
        raw = read_exact(stream, 8)
        if raw is None:
            return None, None, False
        length = struct.unpack('!Q', raw)[0]
    if length > max_size:
        return OP_CLOSE, b'\x03\xe9', True

    mask = read_exact(stream, 4) if masked else None
    if masked and mask is None:
        return None, None, False
    payload = read_exact(stream, length)
    if payload is None:
        return None, None, False
    if masked:
        payload = bytes(byte ^ mask[i % 4] for i, byte in enumerate(payload))
    return opcode, payload, fin


def recv_frame(stream, max_size=65536):
    """读一帧，返回 (opcode, payload)；连接断开返回 (None, None)。"""
    opcode, payload, _ = recv_frame_ex(stream, max_size)
    return opcode, payload


def build_frame(opcode, payload, mask=False):
    """构造服务端帧（服务端发帧默认不掩码）。"""
    data = payload if isinstance(payload, bytes) else payload.encode('utf-8')
    length = len(data)
    head = bytearray([0x80 | opcode])
    if length < 126:
        head.append((0x80 if mask else 0) | length)
    elif length < 65536:
        head.append((0x80 if mask else 0) | 126)
        head.extend(struct.pack('!H', length))
    else:
        head.append((0x80 if mask else 0) | 127)
        head.extend(struct.pack('!Q', length))
    if mask:
        key = os.urandom(4)
        head.extend(key)
        data = bytes(byte ^ key[i % 4] for i, byte in enumerate(data))
    return bytes(head) + data


class Connection(object):
    """一条 WebSocket 连接，由房间工作线程独占读写。"""

    def __init__(self, handler):
        self.handler = handler
        self.stream = handler.rfile
        self.alive = True
        self.room = None
        self.player_id = None
        self.name = '玩家'
        self.write_lock = threading.Lock()

    def send(self, message):
        """发送一条 JSON 消息。"""
        if not self.alive:
            return
        try:
            data = json.dumps(message, ensure_ascii=False).encode('utf-8')
            with self.write_lock:
                self.handler.wfile.write(build_frame(OP_TEXT, data))
                self.handler.wfile.flush()
        except (IOError, OSError):
            self.alive = False

    def ping(self):
        if not self.alive:
            return
        try:
            with self.write_lock:
                self.handler.wfile.write(build_frame(OP_PING, b'ping'))
                self.handler.wfile.flush()
        except (IOError, OSError):
            self.alive = False

    def close(self):
        if not self.alive:
            return
        self.alive = False
        try:
            with self.write_lock:
                self.handler.wfile.write(build_frame(OP_CLOSE, b''))
                self.handler.wfile.flush()
        except (IOError, OSError):
            pass

    def serve(self, on_message, on_close, timeout=300):
        """消息循环：解析分片与 Ping/Pong，把文本消息交给回调。"""
        self.handler.connection.settimeout(timeout)
        fragments = []
        buffered = 0
        try:
            while self.alive:
                opcode, payload, fin = recv_frame_ex(self.stream)
                if opcode is None:
                    break
                if opcode == OP_CLOSE:
                    break
                if opcode == OP_PING:
                    with self.write_lock:
                        self.handler.wfile.write(build_frame(OP_PONG, payload))
                        self.handler.wfile.flush()
                    continue
                if opcode == OP_PONG:
                    continue
                if opcode == OP_TEXT or opcode == 0x0:
                    # 收到新的文本帧时，之前未完成的分片已无意义，直接丢弃。
                    if opcode == OP_TEXT and fragments:
                        fragments = []
                        buffered = 0
                    buffered += len(payload)
                    if buffered > MAX_MESSAGE:
                        self.close()
                        break
                    fragments.append(payload)
                    if not fin:
                        continue
                    try:
                        message = json.loads(b''.join(fragments).decode('utf-8'))
                    except (ValueError, UnicodeDecodeError):
                        # 坏消息只丢弃，不能残留到下一次分片解析。
                        fragments = []
                        buffered = 0
                        continue
                    fragments = []
                    buffered = 0
                    if not isinstance(message, dict):
                        self.send({'type': 'error', 'message': '消息格式错误'})
                        continue
                    try:
                        on_message(self, message)
                    except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
                        # 单个异常操作不应中断整局游戏或断开连接。
                        self.send({'type': 'error', 'message': '无法处理该操作'})
                else:
                    break
        except (IOError, OSError, ValueError):
            pass
        finally:
            if fragments:
                # 未结束的分片消息直接丢弃
                pass
            on_close(self)
