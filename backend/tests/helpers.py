import itertools

_counter = itertools.count()


def sign_up_headers(client, name: str = "Ana", email: str | None = None, password: str = "secret-123") -> dict[str, str]:
    """Creates an account and returns the Authorization header for it."""
    email = email or f"user{next(_counter)}@example.com"
    response = client.post("/auth/register", json={"email": email, "password": password, "display_name": name})
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def create_household(client, headers: dict[str, str], name: str = "Home") -> str:
    response = client.post("/households", json={"name": name}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()["id"]
