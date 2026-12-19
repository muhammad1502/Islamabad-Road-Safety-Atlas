import json
from pathlib import Path

from flask import Flask, jsonify, send_from_directory
from werkzeug.exceptions import HTTPException

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"


def _security_headers():
    # The same headers vercel.json sets online, minus HSTS, which would break plain http://localhost.
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf8"))
    for rule in config.get("headers", []):
        if rule["source"] == "/(.*)":
            return {h["key"]: h["value"].replace("; upgrade-insecure-requests", "") for h in rule["headers"]
                    if h["key"] != "Strict-Transport-Security"}
    return {}


SECURITY_HEADERS = _security_headers()


def create_app():
    from .api import api  # imported here so scripts can use the models without a database URL check

    app = Flask(__name__, static_folder=None)
    app.json.sort_keys = False
    app.register_blueprint(api, url_prefix="/api")

    @app.errorhandler(404)
    def not_found(err):
        return jsonify(error="Not found."), 404

    @app.errorhandler(Exception)
    def server_error(err):
        if isinstance(err, HTTPException):
            return jsonify(error=err.description), err.code
        app.logger.exception(err)
        return jsonify(error="The server could not read the database. Please try again."), 500

    return app


def create_site():
    """Local server: the API plus the website in public/ (Vercel serves public/ itself)."""
    app = create_app()
    # Local only: always revalidate, so edits show on the next reload.
    app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0

    @app.after_request
    def headers(resp):
        resp.headers.setdefault("Cache-Control", "no-cache")
        for key, value in SECURITY_HEADERS.items():
            resp.headers.setdefault(key, value)
        return resp

    @app.get("/")
    @app.get("/<path:path>")
    def static_files(path="index.html"):
        target = PUBLIC / path
        if target.is_dir():
            path = f"{path.rstrip('/')}/index.html"
        if (PUBLIC / path).is_file():
            return send_from_directory(PUBLIC, path)
        return send_from_directory(PUBLIC, "404.html"), 404

    return app
