import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from starlette.requests import Request

import app as sip_app


def request_with_cookie(cookie="session-test"):
    scope = {
        "type": "http",
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/session",
        "raw_path": b"/session",
        "query_string": b"",
        "headers": [(b"cookie", f"sip-session={cookie}".encode())],
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8085),
        "app": sip_app.app,
        "state": {"request_id": "test-request-123"},
    }
    return Request(scope)


class SessionStatusContractTests(unittest.TestCase):
    def test_session_status_confirms_only_the_current_cookie(self):
        session = SimpleNamespace(last_used_at=time.monotonic(), created_at=time.monotonic())
        with patch.object(sip_app, "SESSIONS", {"session-test": session}):
            self.assertEqual(sip_app.session_status(request_with_cookie()), {"connected": True})

    def test_session_status_rejects_missing_or_expired_cookie(self):
        with patch.object(sip_app, "SESSIONS", {}):
            with self.assertRaises(sip_app.SipError) as error:
                sip_app.session_status(request_with_cookie())
        self.assertEqual(error.exception.status_code, 401)
        self.assertEqual(error.exception.detail["code"], "SIP_SESSION_EXPIRED")


class QueryColumnContractTests(unittest.TestCase):
    def test_query_response_includes_column_names_even_for_empty_rows(self):
        class EmptyCursor:
            description = [("PRODUCAO",), ("STATUS",)]
            arraysize = 1

            def execute(self, _sql, _params):
                return None

            def fetchmany(self, _limit):
                return []

            def close(self):
                return None

        class Connection:
            def cursor(self):
                return EmptyCursor()

        now = time.monotonic()
        session = SimpleNamespace(connection=Connection(), username="TEST", lock=threading.Lock(), last_used_at=now, created_at=now)
        with patch.object(sip_app, "SESSIONS", {"session-test": session}):
            result = sip_app.run_query(sip_app.QueryRequest(sql="SELECT PRODUCAO, STATUS FROM VW_TEST"), request_with_cookie())
        self.assertEqual(result["columns"], ["PRODUCAO", "STATUS"])
        self.assertEqual(result["rows"], [])
        self.assertEqual(result["row_count"], 0)


if __name__ == "__main__":
    unittest.main()
