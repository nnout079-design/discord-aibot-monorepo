import socket

import uvicorn
from app import app

listener = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
listener.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
listener.bind(("::", 8201))
listener.listen(128)
uvicorn.Server(uvicorn.Config(app, access_log=False, timeout_keep_alive=5)).run(sockets=[listener])
