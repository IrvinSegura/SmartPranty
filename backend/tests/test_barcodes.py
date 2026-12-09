"""Barcode scanning: Open Food Facts mapping, catalog matching and what each household learns."""

from datetime import date, timedelta
from decimal import Decimal

from app.modules.barcodes.open_food_facts import ProductInfo, parse_product
from app.modules.catalog.service import match_product_name
from app.modules.catalog.units import convert_quantity
from app.seed.load import load_catalog
from tests import helpers

RICE = "7501000111111"
COOKIES = "7502000222222"


def signed_in_household(client) -> str:
    client.headers.update(helpers.sign_up_headers(client))
    return helpers.create_household(client, dict(client.headers))


def test_parse_product_prefers_spanish_name_and_reads_package_size():
    info = parse_product(
        {
            "status": 1,
            "product": {
                "product_name_es": "  Arroz   súper extra Verde Valle ",
                "product_name": "Rice",
                "product_quantity": "900",
                "product_quantity_unit": "G",
            },
        }
    )
    assert info == ProductInfo(name="Arroz súper extra Verde Valle", quantity=Decimal(900), unit="g")


def test_parse_product_without_name_or_with_odd_size():
    assert parse_product({"status": 0, "status_verbose": "product not found"}) is None
    assert parse_product({"status": 1, "product": {"product_name": "  "}}) is None
    # A size in a unit the app does not use is dropped, the name is kept.
    assert parse_product(
        {"status": 1, "product": {"product_name": "Galletas", "product_quantity": "3", "product_quantity_unit": "oz"}}
    ) == ProductInfo(name="Galletas")


def test_match_product_name_only_from_the_start(db):
    catalog = list(load_catalog(db).values())
    assert match_product_name("Leche entera Lala 1 L", catalog).name == "leche"
    assert match_product_name("Arroz super extra Verde Valle", catalog).name == "arroz"
    # "pollo" is a synonym of chicken breast, but this is soup.
    assert match_product_name("Sopa de pollo instantánea", catalog) is None


def test_convert_quantity():
    assert convert_quantity(Decimal(500), "g", "kg") == Decimal("0.5")
    assert convert_quantity(Decimal("1.5"), "l", "ml") == Decimal(1500)
    assert convert_quantity(Decimal(1), "pieza", "kg") is None
    assert convert_quantity(Decimal(1), "kg", "l") is None


def test_scan_known_product_maps_to_catalog_and_package_size(client, fake_products):
    household = signed_in_household(client)
    fake_products.products[RICE] = ProductInfo(name="Arroz súper extra Verde Valle", quantity=Decimal(900), unit="g")

    response = client.get(f"/households/{household}/barcodes/{RICE}")

    assert response.status_code == 200, response.text
    draft = response.json()
    assert draft["display_name"] == "arroz"
    assert draft["matched"] is True
    assert (draft["quantity"], draft["unit"]) == (0.9, "kg")
    assert draft["source"] == "barcode"
    assert draft["barcode"] == RICE


def test_packaged_product_outside_the_catalog_keeps_its_name(client, fake_products):
    household = signed_in_household(client)
    fake_products.products[COOKIES] = ProductInfo(name="Galletas Marías", quantity=Decimal(170), unit="g")

    draft = client.get(f"/households/{household}/barcodes/{COOKIES}").json()

    assert (draft["display_name"], draft["matched"], draft["location"]) == ("Galletas Marías", False, "pantry")
    assert (draft["quantity"], draft["unit"]) == (170, "g")


def test_unknown_code_asks_for_a_name_and_the_household_remembers_it(client, fake_products):
    household = signed_in_household(client)
    url = f"/households/{household}/barcodes/{COOKIES}"

    unknown = client.get(url)
    assert unknown.status_code == 404
    assert "Escribe qué producto es" in unknown.json()["detail"]

    named = client.get(url, params={"name": "galletas de avena"}).json()
    assert (named["display_name"], named["unit"], named["barcode"]) == ("galletas de avena", "pieza", COOKIES)

    # The user keeps them in the fridge; saving teaches the household.
    saved = client.post(f"/households/{household}/pantry", json=[{**named, "location": "fridge", "quantity": 2}])
    assert saved.status_code == 201, saved.text

    again = client.get(url)
    assert again.status_code == 200
    assert (again.json()["display_name"], again.json()["location"], again.json()["quantity"]) == (
        "galletas de avena",
        "fridge",
        2,
    )
    # The household's own answer wins without asking Open Food Facts again.
    assert fake_products.calls == [COOKIES]


def test_learned_codes_stay_in_their_household(client, fake_products):
    household = signed_in_household(client)
    named = client.get(f"/households/{household}/barcodes/{COOKIES}", params={"name": "galletas"}).json()
    client.post(f"/households/{household}/pantry", json=[named])

    other = signed_in_household(client)
    assert client.get(f"/households/{other}/barcodes/{COOKIES}").status_code == 404


def test_same_code_twice_in_one_save_is_learned_once(client, fake_products):
    household = signed_in_household(client)
    fake_products.products[RICE] = ProductInfo(name="Arroz", quantity=Decimal(1), unit="kg")
    draft = client.get(f"/households/{household}/barcodes/{RICE}").json()

    saved = client.post(f"/households/{household}/pantry", json=[draft, {**draft, "location": "fridge"}])

    assert saved.status_code == 201, saved.text
    assert len(saved.json()) == 2
    assert client.get(f"/households/{household}/barcodes/{RICE}").json()["location"] == "fridge"


def test_product_database_outage_is_treated_as_unknown(client, fake_products):
    household = signed_in_household(client)
    fake_products.down = True

    response = client.get(f"/households/{household}/barcodes/{RICE}")

    assert response.status_code == 404


def test_barcode_lookup_validates_the_code_and_membership(client):
    household = signed_in_household(client)
    assert client.get(f"/households/{household}/barcodes/abc123").status_code == 422
    assert client.get(f"/households/{household}/barcodes/1234").status_code == 422

    client.headers.update(helpers.sign_up_headers(client))
    assert client.get(f"/households/{household}/barcodes/{RICE}").status_code == 404


def test_saving_rejects_a_malformed_barcode(client):
    household = signed_in_household(client)
    line = {
        "display_name": "arroz",
        "quantity": 1,
        "unit": "kg",
        "location": "pantry",
        "expires_on": str(date.today() + timedelta(days=30)),
        "barcode": "not-a-code",
    }
    assert client.post(f"/households/{household}/pantry", json=[line]).status_code == 422
