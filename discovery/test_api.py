import json
import threading
import unittest
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from api import Registry,make_server

class ApiTests(unittest.TestCase):
    def setUp(self):
        self.server=make_server(Registry(),0)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True)
        self.thread.start()
        self.base="http://127.0.0.1:"+str(self.server.server_port)
    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
    def post(self,path,data):
        with urlopen(Request(self.base+path,data=json.dumps(data).encode(),headers={"Content-Type":"application/json"}),timeout=5) as response:
            return response.status,json.load(response)
    def test_independent_clients(self):
        service={"id":"synthetic/provider","title":"JSON validation","description":"Validate records","protocol":"mcp","endpoint":"https://example.invalid/mcp","price_per_record_usd":"0.001"}
        self.assertEqual(self.post("/register",service)[0],201)
        need={"query":"JSON validation","records":1000,"max_cost_usd":2}
        self.assertEqual(self.post("/discover",need)[1]["candidates"][0]["id"],service["id"])
        result=self.post("/match",need)[1]["match"]
        self.assertEqual(result["id"],service["id"])
        self.assertFalse(result["verified"])
        self.assertFalse(result["execution_authorized"])
        self.assertIsNone(self.post("/match",{"query":"translation"})[1]["match"])
        self.assertIsNone(self.post("/match",{"query":"JSON","max_cost_usd":0})[1]["match"])
        with self.assertRaises(HTTPError) as err:
            self.post("/register",service)
        self.assertEqual(err.exception.code,400)
    def test_invalid_registration(self):
        with self.assertRaises(HTTPError) as err:
            self.post("/register",{"id":"invalid"})
        self.assertEqual(err.exception.code,400)

if __name__=="__main__":
    unittest.main()
