"""Offline tests of the deterministic rules (no network)."""
import os
import sys
from datetime import date

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

import lookup as L  # noqa: E402


def page(html, url='https://firma.cz/'):
    return L.Page.parse(url, html)


# --- IČO ----------------------------------------------------------------------------------------------------------

def test_ico_checksum():
    assert L.ico_valid('45274649')       # ČEZ
    assert L.ico_valid('00006947')       # Ministerstvo financí
    assert not L.ico_valid('45274648')
    assert not L.ico_valid('1234567')


def test_icos_from_page_skips_blacklist_and_invalid_and_scores_operator_context():
    p = page('<footer>Provozovatel: Firma s.r.o., IČO: 452 74 649</footer>'
             '<p>Platby zajišťuje Shoptet, a.s., IČ 28935675</p><p>IČO: 12345670</p>')
    found = dict(L.icos_from_page(p))
    assert found == {'45274649': 3}


def test_dic_counts_as_ico():
    assert dict(L.icos_from_page(page('<p>DIČ: CZ45274649</p>'))) == {'45274649': 1}


# --- Phones -------------------------------------------------------------------------------------------------------

def test_normalize_phone():
    assert L.normalize_phone('+420 777 123 456') == '+420777123456'
    assert L.normalize_phone('00420 222 333 444') == '+420222333444'
    assert L.normalize_phone('777123456') == '+420777123456'
    assert L.normalize_phone('123 456 789') is None      # template placeholder
    assert L.normalize_phone('800 123 456') is None
    assert L.normalize_phone('777 777 777') is None
    assert L.normalize_phone('+421 905 123 456') is None  # not Czech
    assert L.normalize_phone('12345') is None


def test_phones_from_tel_link_and_keyword_text():
    p = page('<a href="tel:+420 603 111 222">zavolejte</a><p>Telefon: 224 555 666</p>')
    assert L.phones_from_page(p) == ['+420603111222', '+420224555666']


def test_phone_text_needs_keyword_or_prefix_and_skips_ids_and_accounts():
    p = page('<p>Objednávka č. 603 111 222</p><p>IČO: 452 746 490</p>'
             '<p>č. ú. 603111222/0100</p><p>+420 731 222 333</p>')
    assert L.phones_from_page(p) == ['+420731222333']


# --- Platform ------------------------------------------------------------------------------------------------------

def test_platform_shoptet_customer():
    v = L.detect_platform(page('<link href="https://cdn.myshoptet.com/x.css">'))
    assert v['verdict'] == 'uz zakaznik'


def test_platform_woocommerce_with_cart_is_migration():
    v = L.detect_platform(page('<script src="/wp-content/plugins/woocommerce/a.js"></script>'
                               '<a href="/kosik/">Košík</a>'))
    assert v['verdict'] == 'migrace' and v['platforms'] == ['WooCommerce']


def test_wordpress_brochure_site_is_first_eshop_not_migration():
    # platformcheck.sh labelled any <meta generator> site a probable migration.
    v = L.detect_platform(page('<meta name="generator" content="WordPress 6.6"><p>O nás</p>'))
    assert v['verdict'] == 'prvni eshop (jen prezentace)' and v['generator'] == 'WordPress 6.6'


def test_platform_mentioned_in_text_is_not_detected():
    v = L.detect_platform(page('<p>Napojení na Upgates a WooCommerce zvládneme.</p>'))
    assert v['platforms'] == [] and v['verdict'] == 'prvni eshop (jen prezentace)'


def test_image_path_is_not_magento():
    v = L.detect_platform(page('<img src="/image/a.jpg">'))
    assert v['platforms'] == []


# --- Names and domains ---------------------------------------------------------------------------------------------

def test_name_match():
    assert L.name_match('KidnBricks s.r.o.', 'kidnbricks.cz') == 2
    assert L.name_match('HEXA GARDEN s.r.o.', 'hexagarden.cz') == 2
    assert L.name_match('Vinařství Krist s.r.o.', 'vinarstvikrist.cz') == 2
    assert L.name_match('Koudy Lures s.r.o.', 'koudy.cz') == 2
    assert L.name_match('Studio Krása s.r.o.', 'krasa-brno.cz') == 1
    assert L.name_match('Novák a syn s.r.o.', 'kvetiny.cz') == 0


def test_junk_domains():
    assert L.is_junk_domain('webotvurci.cz') == 'agentura_partner_test'
    assert L.is_junk_domain('student.upce.cz') == 'studentsky_ucet'
    assert L.is_junk_domain('seznamc.z') == 'neplatna_domena'
    assert L.is_junk_domain('gmial.com') == 'preklep_v_domene'
    assert L.is_junk_domain('abc.10minutemail.com') == 'agentura_partner_test'
    assert L.is_junk_domain('kidnbricks.cz') is None


def test_brand_from_logo():
    assert L.brand_from_logo('quadroflex-logo.svg') == 'quadroflex'
    assert L.brand_from_logo('logo_curly-my-self_2.png') == 'curly my self'
    assert L.brand_from_logo('logo.png') == ''


def test_brand_domains():
    assert L.brand_domains('Curly my self')[:4] == ['curlymyself.cz', 'curlymyself.com', 'curlymyself.eu',
                                                   'curlymyself.sk']


def test_industry_prefers_specific_division():
    assert L.industry(['47910', '461', '14130'])[0] == 'Oděvy'
    assert L.industry(['47910'])[0] == 'Maloobchod'


# --- Selection ------------------------------------------------------------------------------------------------------

def test_select_new_changed_and_retry():
    q_new = {'eshop_id': '1', 'products': '0'}
    q_same = {'eshop_id': '2', 'products': '0'}
    q_grown = {'eshop_id': '3', 'products': '600'}
    q_retry = {'eshop_id': '4', 'products': '0'}
    state = {
        '2': {'signals_hash': L.signals(q_same), 'status': 'dohledano', 'checked_at': '2026-12-01', 'attempts': '1'},
        '3': {'signals_hash': 'old', 'status': 'nenalezeno', 'produkty': '0', 'checked_at': '2026-12-09',
              'attempts': '1'},
        '4': {'signals_hash': L.signals(q_retry), 'status': 'nenalezeno', 'checked_at': '2026-12-01',
              'attempts': '1'},
    }
    todo = L.select([q_new, q_same, q_grown, q_retry], state, date(2026, 12, 10), 3, 3)
    assert [(q['eshop_id'], revived, attempts) for q, revived, attempts in todo] == [
        ('1', False, 1), ('3', True, 2), ('4', False, 2)]


def test_process_skips_junk_without_network():
    ctx = L.Ctx(ares=L.Ares(), customer_ico={})
    rec = L.process({'eshop_id': '9', 'email_domain': 'webotvurci.cz', 'is_freemail': 'false'}, ctx)
    assert rec['status'] == 'preskoceno' and rec['skip_reason'] == 'agentura_partner_test'
    rec = L.process({'eshop_id': '9', 'email_domain': 'firma.cz', 'is_freemail': 'false',
                     'customer_eshop_ids_same_ico': '123'}, ctx)
    assert rec['skip_reason'] == 'uz_zakaznik'


def test_meta_refresh_target():
    html = '<head><meta http-equiv="refresh" content="0;url= Domac_s.r.o..html" /></head>'
    assert L.META_REFRESH_RE.search(html).group(1).strip() == 'Domac_s.r.o..html'


def test_confidence_ares_name_only_is_medium():
    resolved = {'sources': ['v ARES podle názvu shodného s doménou'], 'name_match': 2,
                'ares': {'active': True}}
    assert L.confidence(resolved, [], '') == 'medium'
    resolved['sources'] = ['na webu firmy – x.cz']
    assert L.confidence(resolved, [], '') == 'high'
