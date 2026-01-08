from flask import Flask, render_template, request, jsonify
from ai_engine import generate_ai_response


app = Flask(__name__)

print(" RUNNING app.py FROM:", __file__)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/generate", methods=["POST"])
def generate():
    try:
        data = request.get_json()
        text = data.get("text", "")
        mode = data.get("mode", "")

        result = generate_ai_response(text, mode)
        return jsonify(result)


    except Exception as e:
        print(" BACKEND ERROR:", e)
        return jsonify({
            "flashcards": [],
            "quiz": [],
            "simplified_explanation": "",
            "summary": ""
        }), 200


if __name__ == "__main__":
    app.run(debug=True)
