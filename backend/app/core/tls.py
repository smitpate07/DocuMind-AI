"""Use the operating system's certificate store for outgoing HTTPS (Supabase, Gemini, OpenAI, JWKS).

Python normally trusts only its bundled `certifi` list. Machines whose antivirus or corporate proxy re-signs
HTTPS traffic trust that proxy's root certificate in the OS store, so without this every outgoing call fails
with CERTIFICATE_VERIFY_FAILED. Verification stays fully on; only the source of trusted roots changes.
In containers the OS store is the image's CA bundle, so behaviour there is unchanged.
"""

import logging

log = logging.getLogger(__name__)
_done = False


def use_system_trust_store() -> None:
    global _done
    if _done:
        return
    try:
        import truststore

        truststore.inject_into_ssl()
    except Exception:  # never block startup over this
        log.warning("could not enable the system certificate store; using certifi", exc_info=True)
    _done = True
