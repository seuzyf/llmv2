# server/send_mail.py
# 通过本机 Outlook 发送邮件
import sys
import os
import json

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')


def main():
    raw = sys.stdin.read()
    if not raw.strip():
        print(json.dumps({"ok": False, "error": "no payload"}))
        sys.exit(1)

    payload = json.loads(raw)

    try:
        import win32com.client as win32
    except ImportError:
        print(json.dumps({
            "ok": False,
            "error": "未安装 pywin32。请执行：pip install pywin32"
        }, ensure_ascii=False))
        sys.exit(1)

    try:
        outlook = win32.Dispatch("outlook.Application")
        mail = outlook.CreateItem(0)
        mail.Subject = payload.get("subject", "")
        mail.HTMLBody = payload.get("body", "")
        if payload.get("to"):
            mail.To = payload["to"]
        if payload.get("cc"):
            mail.CC = payload["cc"]
        if payload.get("bcc"):
            mail.BCC = payload["bcc"]

        for att in payload.get("attachments", []) or []:
            if att and os.path.exists(att):
                mail.Attachments.Add(att)
            else:
                print(f"[warn] 附件不存在: {att}", file=sys.stderr)

        mail.Send()
        print(json.dumps({"ok": True}, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()