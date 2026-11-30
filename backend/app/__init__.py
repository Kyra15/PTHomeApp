from flask import Flask, jsonify
from flask_cors import CORS
from werkzeug.middleware.proxy_fix import ProxyFix

from .config import Config
from .extensions import limiter, supabase_ext
from .routes import register_blueprints


def create_app(config_object=Config):
    """Application factory. Routes live in blueprints under app/routes/."""
    app = Flask(__name__)
    app.config.from_object(config_object)

    # Render (and most hosts) sit behind one proxy; trust its X-Forwarded-For so rate limits see the
    # real client IP instead of lumping every user together.
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)

    # The admin-web SPA runs on its own origin and calls this API from the browser, so it needs CORS.
    # Only /admin/* and /therapist/* are opened up; /patient/* is only called by the native app.
    origins = app.config["CORS_ORIGINS"]
    CORS(app, resources={r"/admin/*": {"origins": origins}, r"/therapist/*": {"origins": origins}})

    supabase_ext.init_app(app)
    limiter.init_app(app)
    register_blueprints(app)

    @app.errorhandler(429)
    def too_many(_err):
        return jsonify(error="You're doing that too often. Please wait a few minutes and try again."), 429

    @app.errorhandler(413)
    def too_big(_err):
        return jsonify(error="That request is too large."), 413

    return app
