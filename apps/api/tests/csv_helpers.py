"""CSV 測試共用。"""
import csv
import io


def as_new(content):
    """拿掉匯出檔的編號與擁有者：變成「當作新物品」的檔案（有編號的列會認出既有物品，見 N-01）。"""
    rows = list(csv.reader(io.StringIO(content.decode("utf-8-sig"))))
    keep = [i for i, name in enumerate(rows[0]) if name not in ("id", "owner", "編號", "擁有者")]
    buf = io.StringIO()
    csv.writer(buf).writerows([[row[i] for i in keep] for row in rows])
    return buf.getvalue()
