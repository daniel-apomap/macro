"""End-to-end check of the /sales routes in a rendered gateway.

Uses the calendar component's harness. Render an installation with this
component, then run it the same way (see ../calendar/test_gateway.py).
"""

import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "calendar_gateway", Path(__file__).parents[1] / "calendar" / "test_gateway.py"
)
calendar_gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(calendar_gateway)

calendar_gateway.SERVICES["workspace-sales"] = ("127.0.0.18", 8080)
TOKEN = calendar_gateway.TOKEN


class SalesRoutes(calendar_gateway.Gateway):
    def test_reads_use_the_read_verifier(self):
        for path in ("/sales/access", "/sales/people", "/sales/catalog"):
            with self.subTest(path=path):
                self.setUp()
                response = self.request(path, origin=None, site="same-origin")
                self.assertEqual(response.status, 200)
                self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
                self.assertEqual(self.last("workspace-sales")[:2], ("GET", path))
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertIsNone(response.getheader("Set-Cookie"))

    def test_writes_need_the_exact_origin(self):
        for method, path in (("PUT", "/sales/people"), ("PUT", "/sales/catalog"), ("POST", "/sales/price")):
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method).status, 200)
                self.assertEqual(self.checks(), ["/_workspace/session/check"])
                self.assertEqual(self.last("workspace-sales")[:2], (method, path))
                self.setUp()
                self.assertEqual(self.request(path, method=method, origin="https://other.test").status, 401)
                self.assertEqual(self.served_by(), [])

    def test_only_the_checked_session_is_forwarded(self):
        sent = {"Authorization": "Bearer x.y.z", "X-Internal-Auth-Key": "key", "Cookie": f"a=b; macro-access-token={TOKEN}"}
        self.assertEqual(self.request("/sales/catalog", method="PUT", cookie=False, headers=sent).status, 200)
        headers = self.last("workspace-sales")[2]
        self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
        self.assertNotIn("authorization", headers)
        self.assertNotIn("x-internal-auth-key", headers)

    def test_refuses_everything_else_before_any_check(self):
        for status, method, path in (
            (404, "GET", "/sales"),
            (404, "GET", "/sales/"),
            (404, "GET", "/sales/health"),
            (404, "GET", "/sales/access/more"),
            (405, "DELETE", "/sales/catalog"),
            (405, "GET", "/sales/price"),
            (400, "GET", "/sales/catalog?token=x"),
            (400, "GET", "/sales/%63atalog"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method).status, status)
        self.assertEqual(self.request("/sales/access", cookie=False).status, 401)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])


def load_tests(loader, _tests, _pattern):
    """Run only this component's tests, not the calendar's inherited ones."""
    names = [name for name in vars(SalesRoutes) if name.startswith("test_")]
    return unittest.TestSuite(SalesRoutes(name) for name in names)


if __name__ == "__main__":
    unittest.main()
