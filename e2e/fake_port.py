import os, pty, sys, tty
m, s = pty.openpty()
tty.setraw(s)
print("PORT", os.ttyname(s), flush=True)
os.write(m, b"Grbl 1.1h ['$' for help]\r\n")
buf = b""
while True:
    for b in os.read(m, 256):
        if b == ord("?"):
            os.write(m, b"<Idle|MPos:0.000,0.000,0.000|FS:0,0>\r\n")
        elif b >= 0x80 or b in b"!~\x18":
            print("BYTE %02x" % b, flush=True)
        elif b == ord("\n"):
            print("LINE", buf.decode(), flush=True)
            buf = b""
            os.write(m, b"ok\r\n")
        else:
            buf += bytes([b])
