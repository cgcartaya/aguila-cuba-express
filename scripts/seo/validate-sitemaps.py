#!/usr/bin/env python3
"""Check the canonical hosts, robots declarations and optionally all sitemap pages."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from urllib.request import Request, urlopen
from urllib.parse import urlsplit
from xml.etree import ElementTree

NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
HOSTS = {
    "elcorralcriollo.com": "elcorralcriollo.com",
    "el-corral-criollo.perlamarketplace.com": "elcorralcriollo.com",
    "wfcargoenviospsl.com": "wfcargoenviospsl.com",
    "luxurytravelpoint.com": "luxurytravelpoint.com",
    "perlamarketplace.com": "www.perlamarketplace.com",
}


def fetch(url, content_type):
    request = Request(url, headers={"User-Agent": "Googlebot"})
    with urlopen(request, timeout=30) as response:
        if response.status != 200 or response.headers.get_content_type() != content_type:
            raise ValueError(f"{url}: HTTP {response.status}, {response.headers.get('Content-Type')}")
        return response.geturl(), response.headers, response.read()


def same_url(first, second):
    left, right = urlsplit(first), urlsplit(second)
    return (
        left.scheme, left.netloc, left.path or "/", left.query
    ) == (
        right.scheme, right.netloc, right.path or "/", right.query
    )


def canonical_host(url, host):
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.netloc != host or parts.fragment:
        raise ValueError(f"Expected https://{host}, got {url}")


def sitemap_urls(url, host, allow_index=True):
    final, _, body = fetch(url, "application/xml")
    canonical_host(final, host)
    root = ElementTree.fromstring(body)
    if len(root) > 50_000 or len(body) > 52_428_800:
        raise ValueError(f"{url}: exceeds sitemap size limits")

    if root.tag == NS + "sitemapindex" and allow_index:
        for node in root:
            shard = node.findtext(NS + "loc")
            canonical_host(shard or "", host)
            yield from sitemap_urls(shard, host, allow_index=False)
    elif root.tag == NS + "urlset":
        for node in root:
            page = node.findtext(NS + "loc")
            canonical_host(page or "", host)
            for link in node.findall("{http://www.w3.org/1999/xhtml}link"):
                canonical_host(link.attrib["href"], host)
            yield page
    else:
        raise ValueError(f"{url}: unexpected XML root {root.tag}")


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.canonicals = []
        self.robots = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "link" and values.get("rel") == "canonical":
            self.canonicals.append(values.get("href", ""))
        if tag == "meta" and values.get("name") in ("robots", "googlebot"):
            self.robots.append(values.get("content", ""))


def check_page(url):
    final, headers, body = fetch(url, "text/html")
    if not same_url(final, url):
        raise ValueError(f"{url}: redirects to {final}")
    metadata = Metadata()
    metadata.feed(body.decode("utf-8", errors="replace"))
    if len(metadata.canonicals) != 1 or not same_url(url, metadata.canonicals[0]):
        raise ValueError(f"{url}: canonical {metadata.canonicals}")
    if any("noindex" in value.lower() for value in [headers.get("X-Robots-Tag", ""), *metadata.robots]):
        raise ValueError(f"{url}: noindex")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all-pages", action="store_true", help="GET every canonical page")
    args = parser.parse_args()
    checked = set()
    for requested, canonical in HOSTS.items():
        _, _, body = fetch(f"https://{requested}/robots.txt", "text/plain")
        sitemap = f"https://{canonical}/sitemap.xml"
        directives = body.decode().splitlines()
        if f"Sitemap: {sitemap}" not in directives or "Disallow: /checkout" not in directives:
            raise ValueError(f"{requested}: inconsistent robots.txt directives")
        pages = list(sitemap_urls(f"https://{requested}/sitemap.xml", canonical))
        if not pages or len(pages) != len(set(pages)):
            raise ValueError(f"{requested}: sitemap is empty or contains duplicates")
        targets = pages if args.all_pages else pages[:3]
        with ThreadPoolExecutor(max_workers=5) as pool:
            list(pool.map(check_page, (url for url in targets if url not in checked)))
        checked.update(targets)
        print(f"{requested} → {canonical} | {len(pages)} canonical URLs")
    print(f"Checked {len(checked)} distinct HTML pages")


if __name__ == "__main__":
    main()
