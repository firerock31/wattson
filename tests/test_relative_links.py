"""Every link, fetch and redirect the dashboards make must be relative.

Wattson can be served under a path prefix by a proxy that strips it before
passing requests on (Home Assistant's Ingress serves add-ons at
/api/hassio_ingress/<token>/). A URL starting with "/" would skip the
prefix and reach the proxy instead of Wattson. Classic is served at
/classic (no trailing slash), so its relative links resolve from the root,
like Studio's.
"""

import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent

# Our own routes and files. A quote, "(" or "=" followed by "/" and one of
# these is a root-relative URL in a page, script or Python string.
ROUTES = r"(api|login|logout|classic|maps|dashboard\.(css|js)|favicon|apple-touch-icon|telemetry\.json|index\.html|#)"
ABSOLUTE = re.compile(r"""["'`(=]/""" + ROUTES)

# Server-side route definitions and the tests themselves name paths as the
# server sees them, after the prefix is stripped; those are fine.
ROUTE_LINE = re.compile(r"@app\.(route|get|post|before_request)|request\.path")


class RelativeLinksTest(unittest.TestCase):
    def files(self):
        yield from (ROOT / name for name in ("report.py", "api.py", "dashboard_auth.py"))
        yield from (ROOT / "static").glob("*.js")
        for pattern in ("*.js", "*.html", "*.css"):
            yield from (ROOT / "studio" / "web").glob(pattern)

    def test_no_root_relative_urls(self):
        found = []
        for path in self.files():
            for number, line in enumerate(path.read_text().splitlines(), 1):
                if ROUTE_LINE.search(line):
                    continue
                if ABSOLUTE.search(line):
                    found.append(f"{path.relative_to(ROOT)}:{number}: {line.strip()}")
        self.assertEqual(found, [], "Use relative URLs:\n" + "\n".join(found))


if __name__ == "__main__":
    unittest.main()
