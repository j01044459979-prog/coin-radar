import unittest
import io
import zipfile
import hashlib
from datetime import datetime, timezone
from binance_archive import parse_archive, months, DAY

class ArchiveTest(unittest.TestCase):
    def fixture(self, count=28):
        t=int(datetime(2026,2,1,tzinfo=timezone.utc).timestamp()*1000)
        rows=["open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore"]
        for i in range(count):
            a=t+i*DAY
            rows.append(f"{a},100,101,99,100,2,{a+DAY-1},200,10,1,100,0")
        out=io.BytesIO()
        with zipfile.ZipFile(out,"w") as z: z.writestr("BTCUSDT-1d-2026-02.csv","\n".join(rows))
        data=out.getvalue()
        return data,(hashlib.sha256(data).hexdigest()+"  BTCUSDT-1d-2026-02.zip").encode()
    def test_verified(self):
        self.assertEqual(len(parse_archive(*self.fixture(),"BTCUSDT","2026-02")),28)
    def test_missing(self):
        with self.assertRaisesRegex(ValueError,"incomplete month"): parse_archive(*self.fixture(27),"BTCUSDT","2026-02")
    def test_checksum(self):
        data,_=self.fixture()
        with self.assertRaisesRegex(ValueError,"checksum mismatch"): parse_archive(data,b"bad","BTCUSDT","2026-02")
    def test_months(self):
        self.assertEqual(months(datetime(2026,12,14,tzinfo=timezone.utc),2),["2026-10","2026-11"])

if __name__=="__main__": unittest.main()
