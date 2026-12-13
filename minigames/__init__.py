# -*- coding: utf-8 -*-
"""离线小游戏合集。

只使用 Python 标准库；所有网页资源都打包在 minigames/web/ 下，
既可以从源码目录运行，也可以从 .pyz 压缩包中直接读取。
"""
from __future__ import print_function

import json
import mimetypes
import pkgutil
import socket
import socketserver
import threading
import webbrowser
from collections import namedtuple
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import unquote, urlsplit

from .net import Connection, handshake as ws_handshake
from .rooms import HUB

__version__ = '1.2.1'

# 添加一个新游戏只需：新建 web/games/<id>/ 目录，并在下面登记一行。
Game = namedtuple('Game', 'id title subtitle description accent icon files')

GAMES = (
    Game(
        id='uno',
        title='UNO 纸牌',
        subtitle='匹配颜色或数字，抢先出完手牌',
        description='支持单机对战三位电脑玩家，也支持 2–4 人局域网房间实时对战。包含跳过、反转、+2 与万能牌。',
        accent='#e08477',
        icon='cards',
        files=('index.html', 'style.css', 'game.js'),
    ),
    Game(
        id='snake',
        title='贪吃蛇',
        subtitle='吃掉果实，别咬到自己的尾巴',
        description='方向键或 WASD 控制小蛇，吃掉果实不断变长。支持单机与局域网多人对战。',
        accent='#7fb69a',
        icon='snake',
        files=('index.html', 'style.css', 'game.js'),
    ),
    Game(
        id='drawguess',
        title='你画我猜',
        subtitle='轮流作画，猜对的人接棒',
        description='仅支持联机：轮流当画师，其他人抢答。猜对的人接棒下一题，画师还能花积分买提示。',
        accent='#d09a72',
        icon='brush',
        files=('index.html', 'style.css', 'game.js'),
    ),
    Game(
        id='fish',
        title='大鱼吃小鱼',
        subtitle='吞掉小鱼，躲开大鱼的追捕',
        description='吃掉小鱼壮大自己，躲开大鱼。洋流、冲刺、护盾与复活机制让每局都充满变数。支持单机与多人联机。',
        accent='#6f9ac1',
        icon='fish',
        files=('index.html', 'style.css', 'game.js'),
    ),
)

GAME_BY_ID = dict((game.id, game) for game in GAMES)

# 可以直接从站点根目录访问的文件：路径 -> (包内资源名, MIME 类型)
# 资源在进程生命周期内不会变化，读到内存后复用，避免每次请求都解压 .pyz。
_RESOURCE_CACHE = {}
_RESOURCE_LOCK = threading.Lock()

ROOT_FILES = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/plaza': ('plaza.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/shared.css': ('shared.css', 'text/css; charset=utf-8'),
    '/compat.js': ('compat.js', 'application/javascript; charset=utf-8'),
    '/game-icons.js': ('game-icons.js', 'application/javascript; charset=utf-8'),
    '/home.css': ('home.css', 'text/css; charset=utf-8'),
    '/home.js': ('home.js', 'application/javascript; charset=utf-8'),
    '/plaza.html': ('plaza.html', 'text/html; charset=utf-8'),
    '/plaza.css': ('plaza.css', 'text/css; charset=utf-8'),
    '/plaza.js': ('plaza.js', 'application/javascript; charset=utf-8'),
    '/net.js': ('net.js', 'application/javascript; charset=utf-8'),
    '/room.css': ('room.css', 'text/css; charset=utf-8'),
    '/room.js': ('room.js', 'application/javascript; charset=utf-8'),
    '/meadow.svg': ('meadow.svg', 'image/svg+xml'),
    '/favicon.svg': ('favicon.svg', 'image/svg+xml'),
}


def room_list_json():
    return json.dumps(HUB.detail(), ensure_ascii=False).encode('utf-8')


def resource(name):
    """读取包内资源，源码目录与 .pyz 压缩包都适用（读到的内容会缓存）。"""
    with _RESOURCE_LOCK:
        cached = _RESOURCE_CACHE.get(name)
    if cached is not None:
        return cached
    data = pkgutil.get_data('minigames', 'web/' + name)
    if data is None:
        raise IOError('缺少资源文件: ' + name)
    with _RESOURCE_LOCK:
        _RESOURCE_CACHE[name] = data
    return data


def content_type(name):
    """根据扩展名推断 MIME 类型（显式声明优先，结果稳定）。"""
    ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
    known = {
        'html': 'text/html; charset=utf-8',
        'css': 'text/css; charset=utf-8',
        'js': 'application/javascript; charset=utf-8',
        'svg': 'image/svg+xml',
        'json': 'application/json; charset=utf-8',
        'png': 'image/png',
        'ico': 'image/x-icon',
    }
    if ext in known:
        return known[ext]
    guessed, _ = mimetypes.guess_type(name)
    if guessed and guessed.startswith('text/'):
        return guessed + '; charset=utf-8'
    return guessed or 'application/octet-stream'


def game_list_json():
    """主页的 GET /api/games 响应体。"""
    payload = [
        {
            'id': game.id,
            'title': game.title,
            'subtitle': game.subtitle,
            'description': game.description,
            'accent': game.accent,
            'icon': game.icon,
            'url': '/play/' + game.id,
        }
        for game in GAMES
    ]
    return json.dumps(payload, ensure_ascii=False).encode('utf-8')


def not_found_page():
    return (
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
        '<title>页面不存在 · 离线小游戏</title>'
        '<link rel="stylesheet" href="/shared.css">'
        '<body class="center-page"><main class="notice-card">'
        '<div class="notice-emoji">:(</div><h1>没有找到这个页面</h1>'
        '<p>可能是地址输错了，或者游戏还没收录进来。</p>'
        '<a class="btn primary" href="/">返回游戏库</a>'
        '</main></body></html>'
    ).encode('utf-8')


def resolve(path):
    """把 URL 路径解析成 (状态码, 响应字节, MIME 类型)。"""
    if path in ROOT_FILES:
        name, ctype = ROOT_FILES[path]
        return 200, resource(name), ctype

    if path == '/api/games':
        return 200, game_list_json(), 'application/json; charset=utf-8'

    if path == '/api/rooms':
        return 200, room_list_json(), 'application/json; charset=utf-8'

    parts = [part for part in path.split('/') if part]
    if len(parts) == 2 and parts[0] in ('play', 'game'):
        game = GAME_BY_ID.get(parts[1])
        if game:
            return 200, resource('games/' + game.id + '/index.html'), 'text/html; charset=utf-8'

    if len(parts) == 3 and parts[0] == 'games':
        game = GAME_BY_ID.get(parts[1])
        # 白名单校验：不信任来自 URL 的任何文件名。
        if game and parts[2] in game.files:
            name = 'games/' + game.id + '/' + parts[2]
            return 200, resource(name), content_type(parts[2])

    return 404, not_found_page(), 'text/html; charset=utf-8'


class MiniGamesHandler(BaseHTTPRequestHandler):
    """只读的本地静态服务，没有写操作、没有外部请求。"""

    server_version = 'MiniGames/' + __version__

    def log_message(self, fmt, *args):
        # 保持控制台清爽；启动信息由 serve() 统一打印。
        pass

    def _respond(self, status, body, ctype):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        # 允许 /play/uno/、/plaza/ 这类带尾斜杠的地址，减少误输入导致的 404。
        if len(path) > 1 and path.endswith('/'):
            path = path.rstrip('/')
        if path == '/ws':
            if not ws_handshake(self):
                self.send_error(400, 'Bad WebSocket handshake')
                return
            conn = Connection(self)
            HUB.add_observer(conn)
            conn.send({'type': 'rooms', 'rooms': HUB.detail()})

            def dispatch(connection, message):
                room = connection.room
                if message.get('action') == 'list':
                    connection.send({'type': 'rooms', 'rooms': HUB.detail()})
                    return
                if room is None:
                    action = message.get('action')
                    if action == 'create':
                        try:
                            room = HUB.create(message.get('kind', 'uno'), connection,
                                              str(message.get('name') or '玩家')[:16])
                        except ValueError:
                            connection.send({'type': 'error', 'message': '未知游戏类型'})
                    elif action == 'join':
                        room = HUB.join(message.get('code', ''), connection,
                                        str(message.get('name') or '玩家')[:16])
                        if room is None:
                            connection.send({'type': 'error', 'message': '房间不存在或已满'})
                    if room is not None:
                        connection.send({'type': 'joined', 'code': room.code, 'kind': room.kind,
                                         'id': connection.player_id})
                        connection.send(room.lobby_state())
                else:
                    room.handle_message(connection, message)

            def on_close(connection):
                HUB.remove_observer(connection)
                if connection.room:
                    connection.room.remove(connection)

            conn.serve(dispatch, on_close)
            return

        try:
            status, body, ctype = resolve(path)
        except (IOError, OSError):
            status, body, ctype = 404, not_found_page(), 'text/html; charset=utf-8'
        self._respond(status, body, ctype)

    def do_HEAD(self):
        self.do_GET()


class Server(socketserver.ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64


def build_server(host='0.0.0.0', port=8765):
    """创建服务器实例（port=0 时由系统分配空闲端口，便于测试）。"""
    return Server((host, port), MiniGamesHandler)


def lan_addresses():
    """尽力找出可用于局域网访问的 IPv4 地址。"""
    result = []
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(('10.255.255.255', 1))
        result.append(sock.getsockname()[0])
    except (IOError, OSError):
        pass
    finally:
        sock.close()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            address = info[4][0]
            if not address.startswith('127.') and address not in result:
                result.append(address)
    except (IOError, OSError):
        pass
    return result


def serve(host='0.0.0.0', port=8765, open_browser=True):
    """启动局域网服务；端口被占用时自动向后寻找可用端口。"""
    httpd = None
    for candidate in range(port, port + 20):
        try:
            httpd = build_server(host, candidate)
            break
        except OSError:
            continue
    if httpd is None:
        raise OSError('端口 %d ~ %d 都被占用了' % (port, port + 19))
    # 端口确定后再启动 ticker，避免绑定失败时留下空转线程。
    HUB.start()

    shown_host = '127.0.0.1' if host in ('0.0.0.0', '') else host
    url = 'http://%s:%d/' % (shown_host, httpd.server_address[1])
    print('  离线小游戏合集已启动')
    print('  本机: ' + url)
    if host in ('0.0.0.0', ''):
        for address in lan_addresses():
            print('  局域网: http://%s:%d/' % (address, httpd.server_address[1]))
    print('  同一 WiFi 下的设备可打开上面的局域网地址联机')
    print('  按 Ctrl+C 停止服务')
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever(poll_interval=0.3)
    except KeyboardInterrupt:
        print('\n  已停止，下次见！')
    finally:
        httpd.server_close()
