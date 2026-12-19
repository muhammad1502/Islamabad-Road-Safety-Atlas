"""Local server: the REST API and the website on http://localhost:5000."""
import os

from dotenv import load_dotenv

load_dotenv()

from app import create_site  # noqa: E402

app = create_site()

if __name__ == "__main__":
    app.run(port=int(os.environ.get("PORT", 5000)), debug=os.environ.get("FLASK_DEBUG") == "1")
