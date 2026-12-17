"""Deterministic contact lookup for Czech trial e-shops (Keboola Python transformation).

Rebuilds the web part of the `bdr-trials-denni-v2` routine without an LLM: every decision is a rule or a score.
Standard library only, so it runs in the stock Keboola Python transformation without extra packages.

Input mapping (in/tables/):
  lookup_queue.csv   output of queue.sql: one row per CZ trial from the last 30 days, with SF signals
  customer_ico.csv   output of queue.sql: IČO of every production project or customer account
  trial_lookup.csv   optional, this step's previous output (state for incremental runs)

Output mapping (out/tables/):
  trial_lookup.csv       one row per processed trial, primary key eshop_id, load incrementally
  trial_lookup_runs.csv  one row per run, primary key run_id, load incrementally

Environment (all optional): LOOKUP_DATA_DIR (default /data), LOOKUP_LIMIT, LOOKUP_ONLY (comma-separated
eshop ids), LOOKUP_WORKERS (default 8), LOOKUP_RETRY_DAYS (default 3), LOOKUP_MAX_ATTEMPTS (default 3).

Privacy: phone numbers from Salesforce never enter this step (queue.sql passes only their source). A number is
written out only when it was published on a public web page (the trial or the company's site), with that URL.
A natural person (OSVČ) is written as "OSVČ", never by name.
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import socket
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

# --------------------------------------------------------------------------------------------------------------
# Reference data
# --------------------------------------------------------------------------------------------------------------

FREEMAIL = {
    'gmail.com', 'googlemail.com', 'seznam.cz', 'email.cz', 'post.cz', 'centrum.cz', 'atlas.cz', 'volny.cz',
    'tiscali.cz', 'quick.cz', 'iol.cz', 'icloud.com', 'me.com', 'mac.com', 'outlook.com', 'outlook.cz',
    'hotmail.com', 'hotmail.cz', 'live.com', 'live.cz', 'msn.com', 'yahoo.com', 'yahoo.co.uk', 'proton.me',
    'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'gmx.de', 'aol.com', 'zoho.com', 'mail.com', 'azet.sk',
    'centrum.sk', 'zoznam.sk', 'post.sk', 'inmail.sk',
}

# Agencies, Shoptet partners, test and throwaway domains: never a lead (METODIKA §2).
JUNK_DOMAINS = {
    'webotvurci.cz', 'webfusion.cz', '55marketing.cz', 'smartemailing.cz', 'test.cz', 'test.com', 'example.com', 'example.cz',
    'mailinator.com', 'yopmail.com', 'temp-mail.org', '10minutemail.com', 'guerrillamail.com', 'id.gle',
}
JUNK_DOMAIN_RE = re.compile(r'(^|\.)(shoptet\.(cz|sk|hu)|myshoptet\.com|team\.blue)$')

# Universities and their faculties: student trials from e-commerce courses (e.g. upce.cz sends dozens a month).
ACADEMIC_DOMAINS = {
    'upce.cz', 'vutbr.cz', 'cuni.cz', 'muni.cz', 'cvut.cz', 'vse.cz', 'mendelu.cz', 'osu.cz', 'slu.cz',
    'utb.cz', 'zcu.cz', 'jcu.cz', 'ujep.cz', 'tul.cz', 'vsb.cz', 'czu.cz', 'uhk.cz', 'upol.cz', 'vscht.cz',
    'vste.cz', 'vspj.cz', 'unicorncollege.cz', 'vsfs.cz', 'vsem.cz', 'mup.cz', 'cevro.cz', 'vsh.cz',
}

# IČO that sit in every trial's template terms (Shoptet, payment and shipping providers) and placeholders.
ICO_BLACKLIST = {
    '28935675', '29210372', '27082440', '26168685', '25112625', '61860476', '26737051', '27924601',
    '12345678', '11111111', '00000000', '87654321',
}

PHONE_PLACEHOLDERS = {'123456789', '800123456', '987654321', '111111111', '000000000', '777777777',
                      '123123123', '999999999'}

# Category and page slugs of an untouched CZ trial template (screen2.sh DEF_CZ).
DEFAULT_SLUGS_CZ = set(
    'boty bryle damske-obleceni detske-obleceni do-domacnosti do-koupelny do-kuchyne do-obyvaku do-pracovny '
    'hodinky jak-nakupovat kontakty kontakt kosik kruhovy-polstar-anabelle modni-doplnky obchodni-podminky '
    'obleceni odpadkovy-kos-curver-25l panske-obleceni panske-sneakersy-runforseven '
    'podminky-ochrany-osobnich-udaju registrace stolni-lampicka-tiny-tim unisex-hodinky-nature prihlaseni '
    'odhlasit hledani sitemap rss blog clanky vyprodej novinky znacky nejprodavanejsi doporucujeme akce '
    'akcni-nabidka o-nas vsechny-produkty zbozi login klient muj-ucet zapomenute-heslo porovnani '
    'oblibene recenze hodnoceni-obchodu napiste-nam znacka'.split()
)

# Platform fingerprints (platformcheck.sh, kept specific: 'mage/' once matched 'image/').
PLATFORMS = [
    ('WooCommerce', r'woocommerce|wc-ajax|wp-content/plugins/woocommerce'),
    ('Shopify', r'cdn\.shopify\.com|Shopify\.theme|myshopify\.com'),
    ('PrestaShop', r'prestashop|/modules/ps_|var prestashop'),
    ('Magento', r'Magento_|data-mage-init|mage/requirejs|catalog/product_compare'),
    ('OpenCart', r'opencart|index\.php\?route=product|catalog/view/theme'),
    ('BigCommerce', r'bigcommerce|cdn[0-9]*\.bigcommerce\.com'),
    ('Wix', r'wixstatic\.com|static\.parastorage\.com|wix-code'),
    ('Squarespace', r'static1\.squarespace\.com|squarespace\.com'),
    ('Webnode', r'webnode\.|cdn\.webnode'),
    ('Upgates', r'upgates|cdn\.upgates\.com'),
    ('Eshop-rychle', r'eshop-rychle'),
    ('Webareal', r'webareal'),
    ('FastCentrik', r'fastcentrik'),
    ('ByznysWeb', r'byznysweb|bwcdn\.cz'),
    ('Shopsys', r'shopsys'),
    ('NetDirect', r'netdirect\.cz'),
    ('Zoner inShop', r'inshop[0-9]*\.cz|zoner-inshop'),
    ('OxyShop', r'oxyshop'),
    ('ShopArena', r'shoparena'),
    ('BohemiaSoft', r'bohemiasoft|webgarden'),
]
PLATFORMS_RE = [(name, re.compile(p, re.I)) for name, p in PLATFORMS]
SHOPTET_RE = re.compile(r'cdn\.myshoptet\.com|Vytvo.{0,3}il\s+Shoptet', re.I)
CART_RE = re.compile(
    r'href="[^"]*/(kosik|cart|objednavka)/?"|add-to-cart|data-cart-|itemprop="price"|"@type"\s*:\s*"Product"', re.I)

# CZ-NACE: first two digits -> industry label; section fallback below. Generic trade codes are skipped
# when a more specific one exists (every trade licence lists 46/47).
NACE_DIVISION = {
    '01': 'Zemědělství', '02': 'Lesnictví', '03': 'Rybářství',
    '10': 'Potraviny', '11': 'Nápoje', '13': 'Textil', '14': 'Oděvy', '15': 'Kůže a obuv', '16': 'Dřevo',
    '17': 'Papír', '18': 'Tisk', '20': 'Chemie a kosmetika', '21': 'Farmacie', '22': 'Plasty a pryž',
    '23': 'Sklo, keramika, stavebniny', '25': 'Kovovýroba', '26': 'Elektronika', '27': 'Elektrická zařízení',
    '28': 'Stroje', '29': 'Automobily', '31': 'Nábytek', '32': 'Ostatní výroba (šperky, hračky, sport)',
    '33': 'Opravy a instalace', '35': 'Energetika', '41': 'Stavebnictví', '42': 'Stavebnictví',
    '43': 'Stavební práce', '45': 'Auta a autodíly', '46': 'Velkoobchod', '47': 'Maloobchod',
    '49': 'Doprava', '52': 'Skladování a logistika', '55': 'Ubytování', '56': 'Gastro',
    '58': 'Vydavatelství', '59': 'Film a video', '62': 'IT a software', '63': 'IT služby a média',
    '68': 'Reality', '69': 'Právo a účetnictví', '70': 'Poradenství', '71': 'Architektura a inženýrství',
    '72': 'Výzkum', '73': 'Reklama a marketing', '74': 'Design a fotografie', '75': 'Veterinární péče',
    '77': 'Půjčovny', '79': 'Cestovní ruch', '82': 'Administrativní služby', '85': 'Vzdělávání',
    '86': 'Zdravotnictví', '88': 'Sociální služby', '90': 'Kultura a umění', '93': 'Sport a rekreace',
    '95': 'Opravy spotřebičů', '96': 'Osobní služby (kosmetika, kadeřnictví)',
}
NACE_GENERIC = {'46', '47', '70', '74', '82', '96'}

LEGAL_SUFFIX_RE = re.compile(
    r'\b(s\.?\s?r\.?\s?o\.?|spol\.?(\s+s\s+r\.?\s?o\.?)?|a\.?\s?s\.?|v\.?\s?o\.?\s?s\.?|k\.?\s?s\.?|'
    r'z\.?\s?s\.?|z\.?\s?u\.?|o\.?\s?p\.?\s?s\.?|se|druzstvo|ltd|gmbh|inc)\b\.?', re.I)
NATURAL_PERSON_FORMS = {'100', '101', '102', '103', '104', '105', '106', '107', '108'}

UA = 'Mozilla/5.0 (compatible; trial-lookup/1.0)'

# --------------------------------------------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------------------------------------------


def fold(s: str) -> str:
    """Lower-case ASCII fold: 'Kůň s.r.o.' -> 'kun s.r.o.'."""
    s = unicodedata.normalize('NFKD', s or '')
    return ''.join(c for c in s if not unicodedata.combining(c)).lower()


def name_tokens(name: str) -> list[str]:
    """Distinctive tokens of a company name, legal form removed: 'KidnBricks s.r.o.' -> ['kidnbricks']."""
    n = LEGAL_SUFFIX_RE.sub(' ', fold(name))
    return [t for t in re.split(r'[^a-z0-9]+', n) if len(t) >= 3]


def domain_label(domain: str) -> str:
    """Registrable label without TLD and www: 'www.kid-n-bricks.cz' -> 'kidnbricks'."""
    host = (domain or '').lower().strip().removeprefix('www.')
    parts = host.split('.')
    label = parts[-2] if len(parts) >= 2 else parts[0]
    return re.sub(r'[^a-z0-9]', '', label)


def name_match(name: str, domain: str) -> int:
    """2 = the name is the domain, 1 = they share a distinctive token, 0 = unrelated."""
    label = domain_label(domain)
    toks = name_tokens(name)
    if not label or not toks:
        return 0
    joined = ''.join(toks)
    if label == joined or label.startswith(joined) or joined.startswith(label) and len(label) >= 5:
        return 2
    if any(len(t) >= 4 and (t in label or label in t and len(label) >= 4) for t in toks):
        return 1
    return 0


def ico_valid(ico: str) -> bool:
    """Czech IČO check digit (mod 11)."""
    if not re.fullmatch(r'\d{8}', ico or ''):
        return False
    s = sum(int(ico[i]) * (8 - i) for i in range(7))
    r = s % 11
    check = 1 if r == 0 else 0 if r == 1 else 11 - r
    return int(ico[7]) == check


def normalize_phone(raw: str) -> str | None:
    """'+420 777 123 456' / '00420777123456' / '777123456' -> '+420777123456'; anything else -> None."""
    d = re.sub(r'\D', '', raw or '')
    if d.startswith('00420'):
        d = d[5:]
    elif d.startswith('420') and len(d) == 12:
        d = d[3:]
    if len(d) != 9 or d[0] not in '2345679' and not d.startswith('8'):
        return None
    if d in PHONE_PLACEHOLDERS or len(set(d)) <= 2 or d in '0123456789876543210':
        return None
    return '+420' + d


def is_junk_domain(domain: str) -> str | None:
    d = (domain or '').lower()
    if not d or '.' not in d or not re.fullmatch(r'[a-z0-9.-]+\.[a-z]{2,10}', d):
        return 'neplatna_domena'
    if any(d == j or d.endswith('.' + j) for j in JUNK_DOMAINS) or JUNK_DOMAIN_RE.search(d):
        return 'agentura_partner_test'
    if any(d == a or d.endswith('.' + a) for a in ACADEMIC_DOMAINS):
        return 'studentsky_ucet'
    # Typo of a freemail domain (seznamc.z, gmial.com) is a broken address, not a company.
    for f in FREEMAIL:
        if d != f and len(d) >= 6 and _edit_distance_le1(d, f):
            return 'preklep_v_domene'
    return None


def _edit_distance_le1(a: str, b: str) -> bool:
    if abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        diff = [i for i in range(len(a)) if a[i] != b[i]]
        return len(diff) == 1 or (len(diff) == 2 and diff[1] == diff[0] + 1
                                  and a[diff[0]] == b[diff[1]] and a[diff[1]] == b[diff[0]])
    if len(a) > len(b):
        a, b = b, a
    i = j = 0
    skipped = False
    while i < len(a) and j < len(b):
        if a[i] != b[j]:
            if skipped:
                return False
            skipped = True
            j += 1
        else:
            i += 1
            j += 1
    return True


# --------------------------------------------------------------------------------------------------------------
# Fetching and parsing pages
# --------------------------------------------------------------------------------------------------------------


class _Parser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self.text: list[str] = []
        self.meta: dict[str, str] = {}
        self.title = ''
        self.lang = ''
        self._skip = 0
        self._in_title = False
        self._a_href: str | None = None
        self._a_text: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = {k: v or '' for k, v in attrs}
        if tag in ('script', 'style', 'noscript', 'svg'):
            self._skip += 1
        elif tag == 'title':
            self._in_title = True
        elif tag == 'html':
            self.lang = a.get('lang', '')
        elif tag == 'meta':
            key = (a.get('name') or a.get('property') or '').lower()
            if key:
                self.meta[key] = a.get('content', '')
        elif tag == 'a':
            self._a_href = a.get('href', '')
            self._a_text = []
        if tag in ('br', 'p', 'div', 'li', 'tr', 'td', 'h1', 'h2', 'h3', 'h4', 'footer', 'address', 'span'):
            self.text.append('\n' if tag != 'span' else ' ')

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'noscript', 'svg') and self._skip:
            self._skip -= 1
        elif tag == 'title':
            self._in_title = False
        elif tag == 'a' and self._a_href is not None:
            self.links.append((self._a_href, ' '.join(''.join(self._a_text).split())))
            self._a_href = None

    def handle_data(self, data):
        if self._skip:
            return
        if self._in_title:
            self.title += data
        self.text.append(data)
        if self._a_href is not None:
            self._a_text.append(data)


@dataclass
class Page:
    url: str
    html: str
    text: str = ''
    title: str = ''
    lang: str = ''
    meta: dict = field(default_factory=dict)
    links: list = field(default_factory=list)   # (absolute url, anchor text)

    @staticmethod
    def parse(url: str, html: str) -> 'Page':
        p = _Parser()
        try:
            p.feed(html)
        except Exception:  # broken markup: keep what was parsed
            pass
        text = re.sub(r'[ \t ]+', ' ', unescape(''.join(p.text)))
        text = re.sub(r'\s*\n\s*', '\n', text)
        links = [(urljoin(url, h), t) for h, t in p.links if h and not h.startswith(('javascript:', '#'))]
        return Page(url=url, html=html, text=text, title=' '.join(p.title.split()), lang=p.lang.lower(),
                    meta=p.meta, links=links)


META_REFRESH_RE = re.compile(r'<meta[^>]+http-equiv=["\']?refresh["\']?[^>]+content=["\']?\s*\d+\s*;\s*url\s*=\s*'
                             r'["\']?\s*([^"\'>]+)', re.I)


def fetch(url: str, timeout: float = 12, max_bytes: int = 3_000_000, _hops: int = 0) -> Page | None:
    """GET a page; https first, then http for bare domains. Follows one same-site meta refresh.
    None if unreachable or not HTML."""
    page = _fetch(url, timeout, max_bytes)
    if page is not None and _hops == 0 and len(page.text.strip()) < 200:
        m = META_REFRESH_RE.search(page.html[:5000])
        if m:
            target = urljoin(page.url, m.group(1).strip())
            if urlparse(target).netloc.removeprefix('www.') == urlparse(page.url).netloc.removeprefix('www.'):
                return fetch(target, timeout, max_bytes, _hops=1) or page
    return page


def _fetch(url: str, timeout: float, max_bytes: int) -> Page | None:
    for attempt in (url, url.replace('https://', 'http://', 1) if url.startswith('https://') else None):
        if not attempt:
            continue
        try:
            req = urllib.request.Request(attempt, headers={
                'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'cs,en;q=0.5',
                'Accept-Encoding': 'gzip, deflate'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                ctype = r.headers.get('Content-Type', '')
                if 'html' not in ctype and 'xml' not in ctype and ctype:
                    return None
                raw = r.read(max_bytes)
                enc = r.headers.get('Content-Encoding', '')
                if enc == 'gzip':
                    raw = zlib.decompress(raw, 16 + zlib.MAX_WBITS)
                elif enc == 'deflate':
                    raw = zlib.decompress(raw)
                charset = r.headers.get_content_charset()
                if not charset:
                    m = re.search(rb'<meta[^>]+charset=["\']?([\w-]+)', raw[:4000], re.I)
                    charset = m.group(1).decode() if m else 'utf-8'
                try:
                    html = raw.decode(charset, errors='replace')
                except LookupError:
                    html = raw.decode('utf-8', errors='replace')
                return Page.parse(r.geturl(), html)
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, ValueError, OSError,
                zlib.error):
            continue
    return None


# --------------------------------------------------------------------------------------------------------------
# Extractors
# --------------------------------------------------------------------------------------------------------------

TEL_LINK_RE = re.compile(r'href=["\']tel:\s*([+0-9 ()./-]{9,})["\']', re.I)
PHONE_TEXT_RE = re.compile(
    r'(?<![\d/])((?:\+|00)?\s?420[\s .-]?)?([2-9]\d{2})[\s .-]?(\d{3})[\s .-]?(\d{3})(?![\d/])')
PHONE_CONTEXT_RE = re.compile(r'tel\b|tel\.|telefon|mobil|volejte|zavolejte|phone|kontakt|infolinka|☎|📞', re.I)
NOT_PHONE_CONTEXT_RE = re.compile(r'i[čc]o?\b|di[čc]\b|ú[čc]et|ucet|č\.\s?ú|iban|swift|bank|spisov|'
                                  r'zapsan|č\.\s?j|registr|psč|psc|datov', re.I)
ICO_TEXT_RE = re.compile(
    r'(?:\bI[ČC]\s?O?|\bIdentifika[čc]n[íi]\s+[čc][íi]slo|\bDI[ČC])\s*[:.]?\s*(?:CZ\s?)?'
    r'((?:\d[  ]?){7}\d)(?!\d)', re.I)
OPERATOR_CONTEXT_RE = re.compile(r'provozovatel|prodávající|prodavajici|společnost|spolecnost|se sídlem|'
                                 r'sídlo|sidlo|firma|obchodní firma|podnikatel', re.I)


def phones_from_page(page: Page) -> list[str]:
    """Phone numbers published on a page: tel: links first, then numbers written next to a phone keyword."""
    out: list[str] = []
    for m in TEL_LINK_RE.finditer(page.html):
        p = normalize_phone(m.group(1))
        if p and p not in out:
            out.append(p)
    text = page.text
    for m in PHONE_TEXT_RE.finditer(text):
        before = text[max(0, m.start() - 40):m.start()]
        line = before.rsplit('\n', 1)[-1]
        if NOT_PHONE_CONTEXT_RE.search(line):  # IČO, DIČ, bank account, file number on the same line
            continue
        if not (m.group(1) or PHONE_CONTEXT_RE.search(before)):
            continue
        p = normalize_phone(''.join(g or '' for g in m.groups()))
        if p and p not in out:
            out.append(p)
    return out


def icos_from_page(page: Page) -> list[tuple[str, int]]:
    """(IČO, context score) found on a page. Score +1 per occurrence, +2 near an operator keyword."""
    found: dict[str, int] = {}
    for m in ICO_TEXT_RE.finditer(page.text):
        ico = re.sub(r'[\s ]', '', m.group(1))
        if ico in ICO_BLACKLIST or not ico_valid(ico):
            continue
        ctx = page.text[max(0, m.start() - 160):m.start()]
        found[ico] = found.get(ico, 0) + 1 + (2 if OPERATOR_CONTEXT_RE.search(ctx) else 0)
    return sorted(found.items(), key=lambda kv: -kv[1])


def detect_platform(page: Page | None) -> dict:
    """Platform verdict for a company web (platformcheck.sh, without its generator-tag bug)."""
    if page is None:
        return {'verdict': 'web nedostupny', 'shoptet': False, 'platforms': [], 'cart': False, 'generator': ''}
    html = page.html
    shoptet = bool(SHOPTET_RE.search(html))
    # Fingerprints only in markup (URLs, attributes, scripts), never in visible text: a page that merely
    # mentions "integrace s Upgates" is not built on Upgates.
    tech = technical_markup(html)
    plats = [name for name, rx in PLATFORMS_RE if rx.search(tech)]
    cart = bool(CART_RE.search(html))
    gen = page.meta.get('generator', '')[:40]
    if shoptet:
        verdict = 'uz zakaznik'
    elif cart:
        verdict = 'migrace'
    elif plats:
        verdict = 'pravdepodobne migrace'
    else:
        # A CMS generator alone (WordPress, Joomla) is a presentation site, not an e-shop.
        verdict = 'prvni eshop (jen prezentace)'
    return {'verdict': verdict, 'shoptet': shoptet, 'platforms': plats, 'cart': cart, 'generator': gen}


def technical_markup(html: str) -> str:
    attrs = re.findall(r'''(?:src|href|content|class|id|data-[\w-]+)\s*=\s*["']([^"']{1,500})''', html, re.I)
    scripts = re.findall(r'<script\b[^>]*>(.{0,20000}?)</script>', html, re.I | re.S)
    return ' '.join(attrs) + ' ' + ' '.join(scripts)


def subpage_links(page: Page, limit: int = 4) -> list[str]:
    """Same-site contact, terms and about pages linked from a home page."""
    host = urlparse(page.url).netloc.removeprefix('www.')
    pri = re.compile(r'kontakt|contact|obchodni-podminky|obchodní podmínky|vop|o-nas|o nás|impressum|'
                     r'about|reklamac|ochrana-osobnich|gdpr|fakturac', re.I)
    seen: list[str] = []
    for href, text in page.links:
        u = urlparse(href)
        if u.scheme not in ('http', 'https') or u.netloc.removeprefix('www.') != host:
            continue
        if not (pri.search(u.path) or pri.search(text)):
            continue
        clean = href.split('#')[0]
        if clean not in seen and clean.rstrip('/') != page.url.rstrip('/'):
            seen.append(clean)
    # Contact pages first, then terms.
    seen.sort(key=lambda h: 0 if re.search(r'kontakt|contact', h, re.I) else 1)
    return seen[:limit]


# --------------------------------------------------------------------------------------------------------------
# Trial screener (screen2.sh)
# --------------------------------------------------------------------------------------------------------------

LOGO_RE = re.compile(r'src=["\'][^"\']*/user/logos/([^"\'?]+)', re.I)
SOCIAL_RE = re.compile(r'href=["\']https?://(?:www\.)?(aukro|heureka|zbozi|glami|instagram|facebook|tiktok)\.'
                       r'[a-z.]+/([A-Za-z0-9_.-]+)', re.I)


def brand_from_logo(logo_file: str) -> str:
    """'quadroflex-logo.svg' -> 'quadroflex'; '' when nothing distinctive is left."""
    stem = re.sub(r'\.(png|jpe?g|svg|webp|gif)$', '', logo_file or '', flags=re.I).lower()
    stem = re.sub(r'(^|[-_ ])(logo|logotyp|final|web|eshop|new|nove|cz|\d+)(?=$|[-_ ])', ' ', stem)
    stem = re.sub(r'[-_]+', ' ', stem).strip()
    return stem if len(stem.replace(' ', '')) >= 3 else ''


def screen_trial(eshop_id: int) -> dict:
    base = f'https://{eshop_id}.myshoptet.com/'
    home = fetch(base)
    if home is None:
        return {'ok': False, 'score': -1, 'pages': []}
    logo = (LOGO_RE.search(home.html) or [None, ''])[1]
    own_logo = bool(logo) and not re.match(r'shoptet-logo', logo, re.I)
    cats: dict[str, str] = {}
    for href, text in home.links:
        u = urlparse(href)
        if u.netloc and not u.netloc.endswith('myshoptet.com'):
            continue
        m = re.fullmatch(r'/([a-z0-9-]{3,45})/', u.path or '')
        if m and m.group(1) not in DEFAULT_SLUGS_CZ and m.group(1) not in cats:
            cats[m.group(1)] = text
    social = sorted({m.group(1).lower() for m in SOCIAL_RE.finditer(home.html)
                     if m.group(2).lower() not in ('', 'shoptet', 'shoptetcz', 'sharer', 'sharer.php', 'share')})
    pages = [home]
    for path in ('obchodni-podminky/', 'kontakty/'):
        p = fetch(base + path)
        if p is not None:
            pages.append(p)
    phones = []
    for p in pages:
        for ph in phones_from_page(p):
            if ph not in phones:
                phones.append(ph)
    icos: dict[str, int] = {}
    for p in pages:
        for ico, sc in icos_from_page(p):
            icos[ico] = icos.get(ico, 0) + sc
    n = len(cats)
    score = (5 if icos else 0) + (4 if phones else 0) + (3 if own_logo else 0) + (3 if social else 0) + \
            (4 if n >= 15 else 3 if n >= 5 else 1 if n >= 1 else 0)
    title = home.meta.get('og:site_name') or home.title
    return {
        'ok': True, 'score': score, 'logo': logo if own_logo else '', 'own_logo': own_logo,
        'brand': brand_from_logo(logo) if own_logo else '', 'categories': cats, 'social': social,
        'phones': phones, 'phone_pages': {ph: _first_page_with(pages, ph) for ph in phones},
        'icos': icos, 'ico_pages': {i: _first_page_with(pages, i) for i in icos},
        'title': title, 'pages': pages,
    }


def _first_page_with(pages: list[Page], needle: str) -> str:
    digits = needle[-9:] if needle.startswith('+420') else needle
    for p in pages:
        if digits in re.sub(r'[\s .-]', '', p.text) or digits in p.html:
            return p.url
    return pages[0].url if pages else ''


def trial_page_label(url: str) -> str:
    if 'obchodni-podminky' in url:
        return 'v testovací verzi – obchodní podmínky'
    if 'kontakt' in url:
        return 'v testovací verzi – kontaktní stránka'
    return 'v testovací verzi – patička'


# --------------------------------------------------------------------------------------------------------------
# Company web
# --------------------------------------------------------------------------------------------------------------


FALLBACK_PATHS = ['/kontakt/', '/kontakty/', '/obchodni-podminky/', '/kontakt.html', '/o-nas/']


def lookup_web(domain: str) -> dict:
    """Home page plus up to four contact/terms pages of a company domain."""
    home = fetch(f'https://{domain}/') or fetch(f'https://www.{domain}/')
    if home is None:
        return {'ok': False, 'domain': domain, 'platform': detect_platform(None), 'pages': []}
    pages = [home] + [p for p in (fetch(u) for u in subpage_links(home)) if p is not None]
    phones: dict[str, str] = {}
    icos: dict[str, int] = {}
    ico_pages: dict[str, str] = {}

    def harvest(p: Page):
        for ph in phones_from_page(p):
            phones.setdefault(ph, p.url)
        for ico, sc in icos_from_page(p):
            icos[ico] = icos.get(ico, 0) + sc
            ico_pages.setdefault(ico, p.url)

    for p in pages:
        harvest(p)
    # No IČO yet: try the usual Czech paths that menus built in JavaScript hide from the parser.
    if not icos:
        seen = {p.url.rstrip('/') for p in pages}
        for path in FALLBACK_PATHS:
            u = urljoin(home.url, path)
            if u.rstrip('/') in seen:
                continue
            p = fetch(u, timeout=8)
            if p is None or p.url.rstrip('/') in seen:
                continue
            seen.add(p.url.rstrip('/'))
            pages.append(p)
            harvest(p)
            if icos:
                break
    czech = home.lang.startswith('cs') or domain.endswith('.cz') or any(ph.startswith('+420') for ph in phones) \
        or bool(icos)
    return {
        'ok': True, 'domain': domain, 'url': home.url, 'title': home.title,
        'description': (home.meta.get('description') or home.meta.get('og:description') or '').strip(),
        'platform': detect_platform(home), 'phones': phones, 'icos': icos, 'ico_pages': ico_pages,
        'czech': czech, 'pages': pages,
    }


def brand_domains(brand: str) -> list[str]:
    base = re.sub(r'[^a-z0-9 ]', '', fold(brand)).strip()
    if not base:
        return []
    variants = [base.replace(' ', ''), base.replace(' ', '-')]
    out = []
    for v in dict.fromkeys(variants):
        for tld in ('cz', 'com', 'eu', 'sk'):
            out.append(f'{v}.{tld}')
    return out


# --------------------------------------------------------------------------------------------------------------
# ARES
# --------------------------------------------------------------------------------------------------------------


class Ares:
    BASE = 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty'

    def __init__(self):
        self._cache: dict[str, dict | None] = {}
        self._lock = threading.Lock()
        self._sem = threading.Semaphore(4)
        self.calls = 0

    def _req(self, url: str, body: dict | None = None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, headers={
            'Accept': 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA})
        for attempt in range(3):
            try:
                with self._sem:
                    self.calls += 1
                    with urllib.request.urlopen(req, timeout=15) as r:
                        return json.load(r)
            except urllib.error.HTTPError as e:
                if e.code in (400, 404):
                    return None
                time.sleep(1 + attempt * 2)
            except (urllib.error.URLError, socket.timeout, TimeoutError, OSError, ValueError):
                time.sleep(1 + attempt * 2)
        return None

    def get(self, ico: str) -> dict | None:
        with self._lock:
            if ico in self._cache:
                return self._cache[ico]
        raw = self._req(f'{self.BASE}/{ico}')
        res = None
        if raw and raw.get('ico'):
            reg = raw.get('seznamRegistraci') or {}
            active = not raw.get('datumZaniku') and any(v == 'AKTIVNI' for v in reg.values())
            res = {
                'ico': raw['ico'], 'name': raw.get('obchodniJmeno', ''), 'active': active,
                'legal_form': str(raw.get('pravniForma', '')),
                'nace': raw.get('czNace2008') or raw.get('czNace') or [],
                'city': (raw.get('sidlo') or {}).get('nazevObce', ''),
            }
        with self._lock:
            self._cache[ico] = res
        return res

    def search(self, name: str) -> list[dict]:
        raw = self._req(f'{self.BASE}/vyhledat', {'obchodniJmeno': name, 'pocet': 10, 'start': 0})
        return [{'ico': e.get('ico', ''), 'name': e.get('obchodniJmeno', ''), 'active': not e.get('datumZaniku')}
                for e in (raw or {}).get('ekonomickeSubjekty', [])]


def industry(nace: list[str]) -> tuple[str, str]:
    """(label, codes) from CZ-NACE codes; the first specific division wins over generic trade codes."""
    divs = [c[:2] for c in nace if re.match(r'\d{2}', c or '')]
    specific = [d for d in divs if d not in NACE_GENERIC and d in NACE_DIVISION]
    pick = specific[0] if specific else next((d for d in divs if d in NACE_DIVISION), '')
    return NACE_DIVISION.get(pick, ''), ','.join(nace[:8])


# --------------------------------------------------------------------------------------------------------------
# Resolution: one trial
# --------------------------------------------------------------------------------------------------------------


@dataclass
class Ctx:
    ares: Ares
    customer_ico: dict[str, str]


def _bool(v) -> bool:
    return str(v).strip().lower() in ('true', '1', 'yes')


def _int(v) -> int:
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return 0


def process(q: dict, ctx: Ctx) -> dict:
    eshop_id = _int(q['eshop_id'])
    domain = (q.get('email_domain') or '').lower()
    freemail = _bool(q.get('is_freemail')) or domain in FREEMAIL
    products = _int(q.get('products'))
    rec = base_record(q)

    # 1. Junk, free.
    if _bool(q.get('is_test_or_partner_address')):
        return skip(rec, 'agentura_partner_test')
    if not freemail:
        reason = is_junk_domain(domain)
        if reason:
            return skip(rec, reason)
    if q.get('customer_eshop_ids_same_ico'):
        return skip(rec, 'uz_zakaznik', f"IČO ze SF patří zákazníkovi (e-shop {q['customer_eshop_ids_same_ico']})")

    # 2. Screener.
    scr = screen_trial(eshop_id)
    rec['v_testu'] = describe_trial(scr, q)
    rec['logo'] = 'ano' if scr.get('own_logo') else 'ne'
    rec['vlastni_kategorie'] = len(scr.get('categories', {}))
    rec['screener_skore'] = scr.get('score', -1)
    worked_on = bool(scr.get('own_logo') or scr.get('categories') or products > 0
                     or (q.get('customization') or '').lower() not in ('', 'false', '0', 'none'))

    # 3. Gate (METODIKA §3): company domain, or trace in the test, or a large catalog.
    gate = (not freemail) or scr.get('score', -1) >= 3 or products >= 500 or len(scr.get('categories', {})) >= 50
    if not gate:
        return skip(rec, 'prazdny_test')

    evidence: list[str] = []

    # 4. Company web: e-mail domain, then brand domains (only to catch an existing Shoptet shop or a migration).
    webs: list[dict] = []
    if not freemail:
        w = lookup_web(domain)
        if w['ok']:
            webs.append(w)
    brand = scr.get('brand') or ''
    brand_web = None
    if brand:
        for d in brand_domains(brand):
            if d == domain or any(w['domain'] == d for w in webs):
                continue
            h = fetch(f'https://{d}/', timeout=8)
            if h is None:
                continue
            if any(t in fold(h.title + ' ' + h.meta.get('og:site_name', '')) for t in name_tokens(brand)) \
                    or SHOPTET_RE.search(h.html):
                brand_web = {'domain': d, 'platform': detect_platform(h), 'url': h.url}
                break
    for w in webs + ([brand_web] if brand_web else []):
        if w['platform']['shoptet']:
            return skip(rec, 'uz_zakaznik', f"web {w['domain']} běží na Shoptetu")

    # 5. IČO candidates with their source and a score.
    cands: dict[str, dict] = {}

    def add(ico: str, source: str, score: int, url: str = ''):
        if ico in ICO_BLACKLIST or not ico_valid(ico):
            return
        c = cands.setdefault(ico, {'score': 0, 'sources': [], 'url': url})
        c['score'] += score
        if source not in c['sources']:
            c['sources'].append(source)
        c['url'] = c['url'] or url

    if q.get('ico_project'):
        add(q['ico_project'], 'na projektu v SF', 3)
    if q.get('ico_lead'):
        add(q['ico_lead'], 'na leadu v SF', 3)
    for ico, sc in (scr.get('icos') or {}).items():
        add(ico, trial_page_label(scr['ico_pages'].get(ico, '')), sc, scr['ico_pages'].get(ico, ''))
    for w in webs:
        for ico, sc in w['icos'].items():
            add(ico, f"na webu firmy – {w['domain']}", sc + 2, w['ico_pages'].get(ico, ''))

    resolved = None
    for ico, c in cands.items():
        a = ctx.ares.get(ico)
        c['ares'] = a
        if not a:
            c['score'] = -99
            continue
        if not a['active']:
            c['score'] -= 5
        names = [domain] if not freemail else []
        names += [w['domain'] for w in webs]
        best = max((name_match(a['name'], d) for d in names), default=0)
        if brand:
            best = max(best, 1 if any(t in fold(a['name']) for t in name_tokens(brand) if len(t) >= 4) else 0)
        c['name_match'] = best
        c['score'] += 3 * best
    ranked = sorted((c | {'ico': i} for i, c in cands.items() if c['score'] > -99), key=lambda c: -c['score'])
    if ranked:
        top = ranked[0]
        tie = len(ranked) > 1 and ranked[1]['score'] == top['score'] and ranked[1]['ico'] != top['ico']
        if not tie:
            resolved = top
        rec['ico_kandidati'] = ','.join(c['ico'] for c in ranked[:5])

    # 6. No IČO: unique exact name match in ARES for a name we already hold.
    if resolved is None and not ranked:
        for nm in (q.get('company_name_project'), q.get('company_name_lead')):
            if not nm or len(name_tokens(nm)) == 0:
                continue
            hits = [h for h in ctx.ares.search(nm) if h['active']]
            exact = [h for h in hits if name_tokens(h['name']) == name_tokens(nm)]
            if len(exact) == 1:
                a = ctx.ares.get(exact[0]['ico'])
                if a:
                    resolved = {'ico': exact[0]['ico'], 'sources': ['v ARES podle názvu firmy ze SF'], 'score': 2,
                                'name_match': max((name_match(a['name'], d) for d in [domain] if not freemail),
                                                  default=0), 'ares': a, 'url': ''}
                break
    # 6b. Still nothing and a company domain: the one active firm in ARES whose name is the domain label.
    if resolved is None and not ranked and not freemail and len(domain_label(domain)) >= 4:
        hits = [h for h in ctx.ares.search(domain_label(domain)) if h['active']
                and name_match(h['name'], domain) == 2]
        if len(hits) == 1:
            a = ctx.ares.get(hits[0]['ico'])
            if a:
                resolved = {'ico': hits[0]['ico'], 'sources': ['v ARES podle názvu shodného s doménou'],
                            'score': 2, 'name_match': 2, 'ares': a, 'url': ''}

    if resolved:
        a = resolved['ares']
        if resolved['ico'] in ctx.customer_ico:
            return skip(rec, 'uz_zakaznik',
                        f"IČO {resolved['ico']} patří zákazníkovi (e-shop {ctx.customer_ico[resolved['ico']]})")
        rec['ico'] = resolved['ico']
        rec['ico_zdroj'] = ' · '.join(resolved['sources'])
        rec['pravni_forma'] = a['legal_form']
        rec['firma'] = 'OSVČ' if a['legal_form'] in NATURAL_PERSON_FORMS else a['name']
        rec['obor'], rec['nace'] = industry(a['nace'])
        if resolved.get('url'):
            evidence.append(resolved['url'])

    if not rec['obor'] and q.get('project_category'):
        rec['obor'] = q['project_category']

    # 7. Phone: Salesforce first (source only), then the trial, then the company web (number + URL).
    phone_sources: list[str] = []
    if q.get('phone_sf_source'):
        phone_sources.append(q['phone_sf_source'])
    for ph in scr.get('phones', []):
        url = scr['phone_pages'].get(ph, '')
        if not rec['telefon']:
            rec['telefon'], rec['telefon_url'] = ph, url
        label = trial_page_label(url)
        if label not in phone_sources:
            phone_sources.append(label)
    for w in webs:
        for ph, url in w['phones'].items():
            if not rec['telefon']:
                rec['telefon'], rec['telefon_url'] = ph, url
            label = f"na webu firmy – {w['domain']}"
            if label not in phone_sources:
                phone_sources.append(label)
            evidence.append(url)
    rec['telefon_zdroj'] = ' · '.join(phone_sources)

    # 8. Platform and what they sell.
    main_web = webs[0] if webs else (brand_web if brand_web else None)
    if main_web:
        plat = main_web['platform']
        rec['web'] = main_web.get('url') or f"https://{main_web['domain']}/"
        rec['platforma'] = ','.join(plat['platforms']) or (f"CMS: {plat['generator']}" if plat['generator'] else '')
        rec['migrace'] = plat['verdict']
        evidence.append(rec['web'])
    cat_names = [t for t in scr.get('categories', {}).values() if t][:8]
    if cat_names:
        rec['prodava'] = 'Kategorie v testu: ' + ', '.join(cat_names)
    elif webs and webs[0].get('description'):
        rec['prodava'] = 'Web: ' + webs[0]['description'][:200]

    # 9. Foreign registration with no tie to Czechia.
    if not freemail and not domain.endswith('.cz') and not rec['ico'] and not phone_sources \
            and not any(w.get('czech') for w in webs) and scr.get('score', 0) < 3:
        return skip(rec, 'zahranicni_bez_vazby_na_cr')

    # 10. Confidence, group, camp, note.
    rec['jistota'] = confidence(resolved, webs, brand)
    has_phone = bool(phone_sources)
    rec['skupina'] = 'telefon' if has_phone else 'ico' if rec['ico'] else 'podklady'
    rec['tabor'] = 'volat' if has_phone else 'emailing' if worked_on else 'nic'
    rec['podklady'] = json.dumps(list(dict.fromkeys(e for e in evidence if e))[:6], ensure_ascii=False)
    rec['poznamka'] = note(rec, q, scr, resolved, brand)
    rec['status'] = 'dohledano' if (rec['ico'] or has_phone) else 'nenalezeno'
    return rec


def confidence(resolved: dict | None, webs: list[dict], brand: str) -> str:
    if not resolved:
        return 'low'
    a = resolved['ares']
    from_own_web = any(s.startswith('na webu firmy') for s in resolved['sources'])
    from_sf = any('SF' in s for s in resolved['sources'])
    nm = resolved.get('name_match', 0)
    if not a['active']:
        return 'low'
    if all(s.startswith('v ARES') for s in resolved['sources']):
        return 'medium'   # a name match alone, nothing on a page ties the firm to the trial
    if nm == 2 or (from_own_web and nm >= 1) or (from_sf and (from_own_web or nm >= 1)):
        return 'high'
    if from_own_web or from_sf or nm == 1 or len(resolved['sources']) >= 2:
        return 'medium'
    return 'low'


def describe_trial(scr: dict, q: dict) -> str:
    if not scr.get('ok'):
        return 'test nedostupný'
    parts = [
        'vlastní logo' if scr.get('own_logo') else 'bez loga',
        f"{len(scr.get('categories', {}))} vlastních kategorií",
        f"{_int(q.get('products'))} produktů",
        f"{_int(q.get('logins'))}× přihlášení",
    ]
    cust = (q.get('customization') or '').strip()
    if cust and cust.lower() not in ('false', '0', 'none'):
        parts.append('customizace')
    if scr.get('social'):
        parts.append('odkazy: ' + ', '.join(scr['social']))
    return ' · '.join(parts)


def note(rec: dict, q: dict, scr: dict, resolved: dict | None, brand: str) -> str:
    bits = []
    if rec['migrace'] == 'migrace':
        bits.append(f"Migrace z {rec['platforma'] or 'jiné platformy'}")
    elif rec['migrace'] == 'pravdepodobne migrace':
        bits.append(f"Pravděpodobně migrace z {rec['platforma']}")
    elif rec['migrace'].startswith('prvni eshop'):
        bits.append('Staví první e-shop (web je jen prezentace)')
    if _int(q.get('products')) >= 500:
        bits.append(f"velký katalog ({_int(q.get('products'))} produktů)")
    if resolved and resolved.get('name_match', 0) == 0 and brand and \
            not any(s.startswith('na webu firmy') or 'SF' in s for s in resolved['sources']):
        bits.append('firma jen podle testu, provozovatel nepotvrzen – může jít o přeprodejce')
    if rec.get('ico_kandidati') and not rec['ico']:
        bits.append(f"víc možných IČO ({rec['ico_kandidati']}) – rozhodnout ručně")
    if not rec['telefon_zdroj']:
        bits.append('telefon nenalezen')
    if q.get('sf_lead_id'):
        bits.append(f"lead v SF ({q.get('lead_owner') or 'bez ownera'})")
    return ' · '.join(bits)


RECORD_FIELDS = [
    'eshop_id', 'sf_project_id', 'created_date', 'checked_at', 'status', 'skip_reason', 'jistota', 'skupina',
    'tabor', 'firma', 'ico', 'ico_zdroj', 'pravni_forma', 'obor', 'nace', 'prodava', 'web', 'platforma',
    'migrace', 'telefon', 'telefon_zdroj', 'telefon_url', 'ico_kandidati', 'v_testu', 'logo',
    'vlastni_kategorie', 'screener_skore', 'produkty', 'podklady', 'poznamka', 'ozivlo', 'signals_hash',
    'attempts',
]


def base_record(q: dict) -> dict:
    r = {k: '' for k in RECORD_FIELDS}
    r.update(eshop_id=_int(q['eshop_id']), sf_project_id=q.get('sf_project_id', ''),
             created_date=q.get('created_date', ''), produkty=_int(q.get('products')))
    return r


def skip(rec: dict, reason: str, detail: str = '') -> dict:
    rec['status'] = 'preskoceno'
    rec['skip_reason'] = reason
    rec['tabor'] = 'nic'
    if detail:
        rec['poznamka'] = detail
    return rec


# --------------------------------------------------------------------------------------------------------------
# Run: selection, state, outputs
# --------------------------------------------------------------------------------------------------------------


def signals(q: dict) -> str:
    keys = ('products', 'logins', 'customization', 'ico_project', 'ico_lead', 'phone_sf_source')
    return hashlib.sha1('|'.join(str(q.get(k) or '') for k in keys).encode()).hexdigest()[:12]


def grew(q: dict, prev: dict) -> bool:
    """METODIKA §6c section C: more products or a new IČO, phone or customization since the last check."""
    return _int(q.get('products')) > _int(prev.get('produkty')) or \
        (bool(q.get('phone_sf_source')) and not prev.get('telefon_zdroj')) or \
        (bool(q.get('ico_project') or q.get('ico_lead')) and not prev.get('ico'))


def select(queue: list[dict], state: dict[str, dict], today: date, retry_days: int, max_attempts: int):
    todo = []
    for q in queue:
        prev = state.get(str(_int(q['eshop_id'])))
        if prev is None:
            todo.append((q, False, 1))
            continue
        attempts = _int(prev.get('attempts')) or 1
        if signals(q) != prev.get('signals_hash'):
            todo.append((q, grew(q, prev), attempts + 1))
            continue
        checked = (prev.get('checked_at') or '')[:10]
        if prev.get('status') == 'nenalezeno' and attempts < max_attempts and checked and \
                date.fromisoformat(checked) <= today - timedelta(days=retry_days):
            todo.append((q, False, attempts + 1))
    return todo


def read_csv(path: str) -> list[dict]:
    if not os.path.exists(path):
        return []
    with open(path, encoding='utf-8', newline='') as f:
        return [{(k or '').lower(): v for k, v in row.items()} for row in csv.DictReader(f)]


def write_csv(path: str, rows: list[dict], fields: list[str]):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)


RUN_FIELDS = ['run_id', 'started_at', 'finished_at', 'v_fronte', 'zpracovano', 'nove', 'ozivle', 'opakovane',
              'dohledano', 'nenalezeno', 'preskoceno', 'telefon', 'ico', 'volat', 'emailing', 'duvody_preskoceni',
              'zdroje_telefonu', 'ares_volani', 'chyby']


def main() -> int:
    data = os.environ.get('LOOKUP_DATA_DIR', '/data')
    workers = _int(os.environ.get('LOOKUP_WORKERS')) or 8
    limit = _int(os.environ.get('LOOKUP_LIMIT'))
    only = {s.strip() for s in os.environ.get('LOOKUP_ONLY', '').split(',') if s.strip()}
    retry_days = _int(os.environ.get('LOOKUP_RETRY_DAYS')) or 3
    max_attempts = _int(os.environ.get('LOOKUP_MAX_ATTEMPTS')) or 3

    started = datetime.now(timezone.utc)
    queue = read_csv(f'{data}/in/tables/lookup_queue.csv')
    if only:
        queue = [q for q in queue if str(_int(q['eshop_id'])) in only]
    state = {str(_int(r['eshop_id'])): r for r in read_csv(f'{data}/in/tables/trial_lookup.csv')}
    customer_ico = {r['ico']: r.get('eshop_ids', '') for r in read_csv(f'{data}/in/tables/customer_ico.csv')}

    todo = select(queue, state, date.today(), retry_days, max_attempts)
    todo.sort(key=lambda t: t[0].get('created_date') or '', reverse=True)
    if limit:
        todo = todo[:limit]
    ctx = Ctx(ares=Ares(), customer_ico=customer_ico)
    errors: list[str] = []

    def run(item):
        q, revived, attempts = item
        try:
            rec = process(q, ctx)
        except Exception as e:  # one broken site must not stop the run
            errors.append(f"{q.get('eshop_id')}: {type(e).__name__}: {e}"[:200])
            rec = skip(base_record(q), 'chyba', f'{type(e).__name__}')
        rec['checked_at'] = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        rec['ozivlo'] = 'true' if revived else 'false'
        rec['signals_hash'] = signals(q)
        rec['attempts'] = attempts
        return rec

    with ThreadPoolExecutor(max_workers=workers) as pool:
        records = list(pool.map(run, todo))

    write_csv(f'{data}/out/tables/trial_lookup.csv', records, RECORD_FIELDS)
    reasons: dict[str, int] = {}
    phone_src: dict[str, int] = {}
    for r in records:
        if r['skip_reason']:
            reasons[r['skip_reason']] = reasons.get(r['skip_reason'], 0) + 1
        for s in filter(None, r['telefon_zdroj'].split(' · ')):
            key = 'na webu firmy' if s.startswith('na webu firmy') else s
            phone_src[key] = phone_src.get(key, 0) + 1
    run_row = {
        'run_id': started.strftime('%Y%m%dT%H%M%S'),
        'started_at': started.strftime('%Y-%m-%dT%H:%M:%SZ'),
        'finished_at': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'v_fronte': len(queue), 'zpracovano': len(records),
        'nove': sum(1 for _, _, a in todo if a == 1),
        'ozivle': sum(1 for _, rv, _ in todo if rv),
        'opakovane': sum(1 for _, rv, a in todo if a > 1 and not rv),
        'dohledano': sum(1 for r in records if r['status'] == 'dohledano'),
        'nenalezeno': sum(1 for r in records if r['status'] == 'nenalezeno'),
        'preskoceno': sum(1 for r in records if r['status'] == 'preskoceno'),
        'telefon': sum(1 for r in records if r['telefon_zdroj']),
        'ico': sum(1 for r in records if r['ico']),
        'volat': sum(1 for r in records if r['tabor'] == 'volat'),
        'emailing': sum(1 for r in records if r['tabor'] == 'emailing'),
        'duvody_preskoceni': json.dumps(reasons, ensure_ascii=False),
        'zdroje_telefonu': json.dumps(phone_src, ensure_ascii=False),
        'ares_volani': ctx.ares.calls, 'chyby': json.dumps(errors[:20], ensure_ascii=False),
    }
    write_csv(f'{data}/out/tables/trial_lookup_runs.csv', [run_row], RUN_FIELDS)
    print(json.dumps(run_row, ensure_ascii=False, indent=1))
    return 0


if __name__ == '__main__':
    sys.exit(main())
