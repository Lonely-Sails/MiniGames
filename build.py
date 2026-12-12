# -*- coding: utf-8 -*-
"""把源码打包成可分发的 .pyz 单文件。

用法:
    python build.py                 # 生成 minigames.pyz
    python build.py --out my.pyz    # 指定输出文件名

生成的 .pyz 需要目标机器安装 Python 3.6+；Windows 上双击即可运行
（安装 Python 时勾选 "Add Python to PATH" 与文件关联）。
"""
from __future__ import print_function

import argparse
import os
import shutil
import tempfile
import zipapp

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, 'minigames')
ENTRY = os.path.join(HERE, '__main__.py')
DEFAULT_OUT = os.path.join(HERE, 'minigames.pyz')


def include(path):
    """排除缓存文件与编辑器临时文件，保证包内干净。"""
    parts = path.parts
    if '__pycache__' in parts or path.name.endswith('.pyc'):
        return False
    if path.name.startswith('.') or path.name.endswith('~'):
        return False
    return True


def main():
    parser = argparse.ArgumentParser(description='打包离线小游戏合集为 .pyz')
    parser.add_argument('--out', default=DEFAULT_OUT, help='输出文件路径')
    args = parser.parse_args()

    # 先校验源码树，避免在临时目录复制到一半才报出难懂的 FileNotFoundError。
    if not os.path.isdir(SOURCE):
        raise SystemExit('找不到源码目录: ' + SOURCE)
    if not os.path.isfile(ENTRY):
        raise SystemExit('找不到 zipapp 入口文件: ' + ENTRY)

    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir and not os.path.isdir(out_dir):
        os.makedirs(out_dir)

    # 在临时目录里组装归档根目录：包目录 + 顶层 __main__.py。
    staging = tempfile.mkdtemp(prefix='minigames-build-')
    try:
        shutil.copytree(SOURCE, os.path.join(staging, 'minigames'), ignore=shutil.ignore_patterns(
            '__pycache__', '*.pyc', '.*', '*~'))
        shutil.copy2(ENTRY, os.path.join(staging, '__main__.py'))

        zipapp.create_archive(
            staging,
            args.out,
            interpreter='/usr/bin/env python3',
            filter=include,
            compressed=True,
        )
    finally:
        shutil.rmtree(staging)

    size = os.path.getsize(args.out)
    print('已生成: %s (%.1f KB)' % (args.out, size / 1024.0))


if __name__ == '__main__':
    main()
