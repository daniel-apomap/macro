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


UUID = calendar_gateway.UUID
LINK = f"/offer/{'aZ0-_' * 8}abc"


class SalesRoutes(calendar_gateway.Gateway):
    def test_reads_use_the_read_verifier(self):
        for path in (
            "/sales/access",
            "/sales/catalog",
            "/sales/settings",
            "/sales/mailboxes",
            f"/sales/quotes/{UUID}",
            f"/sales/quotes/{UUID}/document",
            f"/sales/companies/{UUID}",
            "/sales/stock",
            f"/sales/orders/{UUID}/label",
            "/sales/forecast",
            "/sales/forecast/months",
        ):
            with self.subTest(path=path):
                self.setUp()
                response = self.request(path, origin=None, site="same-origin")
                self.assertEqual(response.status, 200)
                self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
                self.assertEqual(self.last("workspace-sales")[:2], ("GET", path))
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertIsNone(response.getheader("Set-Cookie"))

    def test_writes_need_the_exact_origin(self):
        for method, path in (
            ("PUT", "/sales/people"),
            ("PUT", "/sales/catalog"),
            ("POST", "/sales/price"),
            ("PUT", "/sales/connections/dhl"),
            ("DELETE", "/sales/connections/mollie"),
            ("POST", "/sales/connections/dhl/check"),
            ("DELETE", "/sales/logo"),
            ("POST", "/sales/quotes"),
            ("PUT", f"/sales/quotes/{UUID}"),
            ("DELETE", f"/sales/quotes/{UUID}"),
            ("POST", f"/sales/quotes/{UUID}/follow-up"),
            ("POST", "/sales/orders/supply"),
            ("POST", f"/sales/orders/{UUID}/ship"),
            ("PUT", f"/sales/products/{UUID}"),
            ("POST", f"/sales/devices/{UUID}/status"),
            ("POST", "/sales/forecast/refresh"),
        ):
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

    def test_the_logo_loads_as_an_image_of_the_app_only(self):
        for path in ("/sales/logo", "/sales/logo?v=1798579000000"):
            with self.subTest(path=path):
                self.setUp()
                response = self.request(path, origin=None, site="same-origin", mode="no-cors", dest="image")
                self.assertEqual(response.status, 200)
                self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
                self.assertEqual(self.last("workspace-sales")[:2], ("GET", path))
        self.setUp()
        response = self.request("/sales/logo", origin=None, site="cross-site", mode="no-cors", dest="image")
        self.assertEqual(response.status, 403)
        self.assertEqual(self.request("/sales/logo", cookie=False).status, 401)
        self.assertEqual(self.served_by(), [])

    def test_an_api_key_goes_to_the_service_alone(self):
        key = "mak_" + "0123456789abcdef" * 4
        sent = {
            "X-Macro-User-Api-Key": key,
            "Authorization": "Bearer x.y.z",
            "X-Internal-Auth-Key": "key",
            "Cookie": f"macro-access-token={TOKEN}",
        }
        for method, path in (
            ("GET", "/sales/access"),
            ("GET", "/sales/stock"),
            ("GET", "/sales/forecast/months"),
            ("POST", "/sales/quotes"),
            ("PUT", f"/sales/quotes/{UUID}"),
        ):
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method, cookie=False, origin=None, headers=sent).status, 200)
                self.assertEqual(self.checks(), [])
                seen = self.last("workspace-sales")
                self.assertEqual(seen[:2], (method, path))
                self.assertEqual(seen[2]["x-macro-user-api-key"], key)
                for name in ("cookie", "authorization", "x-internal-auth-key"):
                    self.assertNotIn(name, seen[2])
        self.setUp()
        for status, path, changed in (
            (404, "/sales/health", {}),
            (400, "/sales/stock?token=x", {}),
            (403, "/sales/stock", {"X-Macro-Code-Execution": "1"}),
        ):
            with self.subTest(path=path):
                self.assertEqual(self.request(path, cookie=False, headers={**sent, **changed}).status, status)
        malformed = {"X-Macro-User-Api-Key": "mak_short"}
        self.assertEqual(self.request("/sales/stock", cookie=False, headers=malformed).status, 401)
        self.assertEqual(self.served_by(), [])

    def test_refuses_everything_else_before_any_check(self):
        for status, method, path in (
            (404, "GET", "/sales"),
            (404, "GET", "/sales/"),
            (404, "GET", "/sales/health"),
            (404, "GET", "/sales/access/more"),
            (404, "GET", "/sales/connections/channel"),
            (404, "POST", f"/sales/orders/{UUID}/delete"),
            (405, "GET", "/sales/connections/dhl"),
            (405, "DELETE", "/sales/catalog"),
            (405, "GET", "/sales/price"),
            (400, "GET", "/sales/catalog?token=x"),
            (400, "GET", "/sales/logo?token=x"),
            (400, "GET", "/sales/%63atalog"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method).status, status)
        self.assertEqual(self.request("/sales/access", cookie=False).status, 401)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    def test_a_customer_needs_no_session_and_sends_no_credential(self):
        sent = {"Authorization": "Bearer x.y.z", "X-Internal-Auth-Key": "key"}
        for method, path in (
            ("GET", LINK),
            ("GET", f"{LINK}?utm_source=mail"),
            ("GET", f"{LINK}/document"),
            ("GET", f"{LINK}/logo"),
            ("GET", "/offer/assets/offer.js"),
            ("GET", "/offer/assets/inter.woff2"),
            ("GET", "/offer/assets/OFL.txt"),
            ("POST", f"{LINK}/price"),
            ("POST", f"{LINK}/seen"),
            ("POST", f"{LINK}/accept"),
        ):
            with self.subTest(method=method, path=path):
                self.setUp()
                response = self.request(path, method=method, headers=sent)
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertEqual(self.checks(), [])
                seen = self.last("workspace-sales")
                self.assertEqual(seen[:2], (method, path))
                for name in ("cookie", "authorization", "x-internal-auth-key"):
                    self.assertNotIn(name, seen[2])
                if method == "POST":
                    self.assertEqual(seen[2]["origin"], calendar_gateway.ORIGIN)

    def test_other_offer_paths_reach_nothing(self):
        for method, path in (
            ("GET", "/offer"),
            ("GET", "/offer/"),
            ("GET", "/offer/short"),
            ("GET", f"{LINK}/accept"),
            ("GET", f"{LINK}/other"),
            ("DELETE", LINK),
            ("GET", "/offer/assets/client.ts"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method).status, 404)
        self.assertEqual(self.request(f"{LINK}/../../sales/quotes").status, 400)
        self.assertEqual(self.served_by(), [])

    def test_too_large_a_signature_is_refused(self):
        body = b"x" * (129 * 1024)
        self.assertEqual(self.request(f"{LINK}/accept", method="POST", body=body).status, 413)
        self.assertEqual(self.served_by(), [])

    def test_a_flood_of_messages_is_limited(self):
        statuses = [self.request(f"{LINK}/question", method="POST").status for _ in range(12)]
        self.assertIn(429, statuses)


def load_tests(loader, _tests, _pattern):
    """Run only this component's tests, not the calendar's inherited ones.

    The flood comes last: it uses up the budget the other writes need.
    """
    names = [name for name in vars(SalesRoutes) if name.startswith("test_")]
    names.sort(key=lambda name: "flood" in name)
    return unittest.TestSuite(SalesRoutes(name) for name in names)


if __name__ == "__main__":
    unittest.main()
