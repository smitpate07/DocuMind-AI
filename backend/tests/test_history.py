"""Chat history: conversations are listed newest first, searchable, renameable and deletable; a conversation
remembers its 'Search in' scope and keeps using it when continued."""

from conftest import auth

A = ("contract.txt", b"Master Services Agreement. Payment term is 45 days.")
B = ("policy.txt", b"Travel Policy. Economy class for flights under six hours.")
C = ("handbook.txt", b"Employee Handbook. Annual leave is 25 days per year.")


def upload(client, *files):
    return client.post("/api/documents", headers=auth(),
                       files=[("files", (n, d, "text/plain")) for n, d in files]).json()


def ask(client, question, **extra):
    r = client.post("/api/chat", headers=auth(), json={"question": question, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def history(client, q=None):
    return client.get("/api/conversations" + (f"?q={q}" if q else ""), headers=auth()).json()


def test_history_lists_newest_first_and_reopens_with_messages(client):
    upload(client, A)
    first = ask(client, "What is the payment term?")
    second = ask(client, "Is there a travel policy?")
    ask(client, "And the notice period?", conversation_id=first["conversation_id"])  # first becomes newest

    listed = history(client)
    assert [c["id"] for c in listed] == [first["conversation_id"], second["conversation_id"]]
    assert listed[0]["title"] == "What is the payment term?" and listed[0]["collection_id"] is None

    detail = client.get(f"/api/conversations/{first['conversation_id']}", headers=auth()).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant", "user", "assistant"]
    assert detail["messages"][1]["citations"][0]["filename"] == "contract.txt"


def test_conversation_remembers_and_keeps_its_collection_scope(client):
    group = upload(client, A, B)["collection"]
    upload(client, C)
    started = ask(client, "payment term days", collection_id=group["id"])
    conv = history(client)[0]
    assert conv["collection_id"] == group["id"] and conv["collection_name"] == group["name"]

    # Continuing uses the stored scope even if the client sends none: the handbook stays out of reach.
    follow = ask(client, "How many days of annual leave per year?", conversation_id=started["conversation_id"])
    assert all(c["filename"] != "handbook.txt" for c in follow["citations"])

    client.put(f"/api/collections/{group['id']}", headers=auth(), json={"name": "Legal pack"})
    assert history(client)[0]["collection_name"] == "Legal pack"  # shows the collection's current name


def test_deleted_collection_falls_back_to_all_documents(client):
    group = upload(client, A, B)["collection"]
    upload(client, C)
    started = ask(client, "payment term", collection_id=group["id"])
    client.delete(f"/api/collections/{group['id']}", headers=auth())  # ungroup: files stay

    conv = client.get(f"/api/conversations/{started['conversation_id']}", headers=auth()).json()
    assert conv["collection_id"] is None and conv["collection_deleted"] is True
    assert conv["collection_name"] == group["name"]
    follow = ask(client, "How many days of annual leave per year?", conversation_id=started["conversation_id"])
    assert {c["filename"] for c in follow["citations"]} == {"handbook.txt"}  # now searches everything


def test_search_rename_delete(client):
    upload(client, A, C)
    pay = ask(client, "What is the payment term?")
    leave = ask(client, "How much annual leave?")

    assert [c["id"] for c in history(client, "payment")] == [pay["conversation_id"]]
    assert [c["id"] for c in history(client, "25 days")] == [leave["conversation_id"]]  # matches answer text
    assert history(client, "100%_nothing") == []  # LIKE wildcards are taken literally

    r = client.put(f"/api/conversations/{pay['conversation_id']}", headers=auth(), json={"title": "Payments"})
    assert r.json()["title"] == "Payments"
    assert [c["id"] for c in history(client)] == [leave["conversation_id"], pay["conversation_id"]]  # order kept

    assert client.delete(f"/api/conversations/{pay['conversation_id']}", headers=auth()).status_code == 204
    assert [c["id"] for c in history(client)] == [leave["conversation_id"]]
    assert client.get(f"/api/conversations/{pay['conversation_id']}", headers=auth()).status_code == 404


def test_history_is_per_user(client):
    upload(client, A)
    started = ask(client, "payment term")
    assert client.get("/api/conversations", headers=auth("user-b")).json() == []
    assert client.get(f"/api/conversations/{started['conversation_id']}", headers=auth("user-b")).status_code == 404
    r = client.post("/api/chat", headers=auth("user-b"),
                    json={"question": "x", "conversation_id": started["conversation_id"]})
    assert r.status_code == 404
