"""Collections: files uploaded together are grouped (each still indexed on its own); a document can be in several
collections; ungroup vs delete-with-files; empty collections disappear; strictly per user."""

from conftest import auth

A = ("contract.txt", b"Master Services Agreement. Payment term is 45 days.")
B = ("policy.txt", b"Travel Policy. Economy class for flights under six hours.")
C = ("handbook.txt", b"Employee Handbook. Annual leave is 25 days per year.")


def upload(client, *files, user="user-a", name=None, purpose="library"):
    params = f"?purpose={purpose}" + (f"&collection_name={name}" if name else "")
    r = client.post(f"/api/documents{params}", headers=auth(user),
                    files=[("files", (n, d, "text/plain")) for n, d in files])
    assert r.status_code == 202, r.text
    return r.json()


def collections(client, user="user-a"):
    return client.get("/api/collections", headers=auth(user)).json()


def test_multi_file_upload_creates_a_collection_single_file_does_not(client):
    body = upload(client, A, B)
    group = body["collection"]
    assert group and group["name"].startswith("Upload · ")
    assert sorted(group["document_ids"]) == sorted(d["id"] for d in body["documents"])
    # Each file keeps its own chunks (indexed separately, cited separately).
    for doc in body["documents"]:
        assert client.get(f"/api/documents/{doc['id']}", headers=auth()).json()["chunk_count"] >= 1

    assert upload(client, C)["collection"] is None
    assert len(collections(client)) == 1


def test_named_collection_and_reuploaded_file_joins_it(client):
    first = upload(client, A, B)
    second = upload(client, A, C, name="Legal pack")  # A already exists: no new copy, but it joins the group
    assert [d["filename"] for d in second["duplicates"]] == ["contract.txt"]
    assert second["collection"]["name"] == "Legal pack"
    a_id = first["documents"][0]["id"]
    in_groups = [c["name"] for c in collections(client) if a_id in c["document_ids"]]
    assert len(in_groups) == 2  # one document, several collections


def test_rename_add_remove_and_auto_prune(client):
    body = upload(client, A, B)
    cid, (a, b) = body["collection"]["id"], [d["id"] for d in body["documents"]]
    c = upload(client, C)["documents"][0]["id"]

    assert client.put(f"/api/collections/{cid}", headers=auth(), json={"name": "Q4 docs"}).json()["name"] == "Q4 docs"
    added = client.post(f"/api/collections/{cid}/documents", headers=auth(), json={"document_ids": [c]}).json()
    assert set(added["document_ids"]) == {a, b, c}

    for doc in (a, b, c):
        assert client.delete(f"/api/collections/{cid}/documents/{doc}", headers=auth()).status_code == 204
    assert collections(client) == []  # emptied -> removed
    assert len(client.get("/api/documents", headers=auth()).json()) == 3  # documents kept


def test_ungroup_keeps_files_delete_removes_them(client):
    group = upload(client, A, B)["collection"]
    assert client.delete(f"/api/collections/{group['id']}", headers=auth()).status_code == 204
    assert collections(client) == [] and len(client.get("/api/documents", headers=auth()).json()) == 2

    group = upload(client, C, ("notes.txt", b"Budget approved at 1.2 million."))["collection"]
    r = client.delete(f"/api/collections/{group['id']}?delete_documents=true", headers=auth())
    assert r.status_code == 204
    names = {d["filename"] for d in client.get("/api/documents", headers=auth()).json()}
    assert names == {"contract.txt", "policy.txt"}
    assert client.post("/api/chat", headers=auth(), json={"question": "annual leave"}).json()["citations"] == []


def test_deleting_a_document_updates_its_collections(client):
    body = upload(client, A, B)
    a, b = [d["id"] for d in body["documents"]]
    client.delete(f"/api/documents/{a}", headers=auth())
    assert collections(client)[0]["document_ids"] == [b]
    client.delete(f"/api/documents/{b}", headers=auth())
    assert collections(client) == []


def test_analysis_uploads_are_never_grouped(client):
    body = upload(client, A, B, purpose="analysis")
    assert body["collection"] is None and collections(client) == []
    group = upload(client, C, ("x.txt", b"Some other text here."))["collection"]
    r = client.post(f"/api/collections/{group['id']}/documents", headers=auth(),
                    json={"document_ids": [body["documents"][0]["id"]]})
    assert r.status_code == 404


def test_collections_are_per_user(client):
    group = upload(client, A, B)["collection"]
    assert collections(client, user="user-b") == []
    assert client.put(f"/api/collections/{group['id']}", headers=auth("user-b"), json={"name": "x"}).status_code == 404
    assert client.delete(f"/api/collections/{group['id']}", headers=auth("user-b")).status_code == 404


def test_ask_within_a_collection(client):
    group = upload(client, A, B)["collection"]       # contract + policy
    upload(client, C)                                # handbook, not in the collection
    q = {"question": "How many days of annual leave per year?"}

    everywhere = client.post("/api/chat", headers=auth(), json=q).json()
    assert {c["filename"] for c in everywhere["citations"]} == {"handbook.txt"}

    scoped = client.post("/api/chat", headers=auth(), json={**q, "collection_id": group["id"]}).json()
    assert all(c["filename"] in {"contract.txt", "policy.txt"} for c in scoped["citations"])
    assert "handbook.txt" not in scoped["answer"]

    pay = client.post("/api/chat", headers=auth(), json={"question": "payment term days",
                                                          "collection_id": group["id"]}).json()
    assert pay["citations"] and pay["citations"][0]["filename"] == "contract.txt"


def test_ask_with_unknown_or_foreign_collection_is_404(client):
    group = upload(client, A, B)["collection"]
    body = {"question": "payment term", "collection_id": group["id"]}
    assert client.post("/api/chat", headers=auth("user-b"), json=body).status_code == 404
    assert client.get("/api/conversations", headers=auth("user-b")).json() == []  # nothing left behind
    with client.stream("POST", "/api/chat/stream", headers=auth("user-b"), json=body) as r:
        assert "event: error" in "".join(r.iter_text())


def test_empty_document_scope_searches_nothing(client):
    upload(client, A)
    body = client.post("/api/chat", headers=auth(), json={"question": "payment term", "document_ids": []}).json()
    assert body["citations"] == [] and not body["grounded"]
