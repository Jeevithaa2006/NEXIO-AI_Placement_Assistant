import os, json,uuid
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from flask import Flask, request, jsonify
from flask_cors import CORS
from pymongo import MongoClient
from dotenv import load_dotenv
from werkzeug.security import generate_password_hash, check_password_hash
from apscheduler.schedulers.background import BackgroundScheduler
from pywebpush import webpush, WebPushException
import jwt
from google import genai
from pathlib import Path

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)
app = Flask(__name__)
app.config["SECRET_KEY"] = os.getenv("JWT_SECRET", "dev-only-change-me")
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")

CORS(
    app,
    resources={
        r"/api/*": {
            "origins": [
                "http://localhost:5173",
                "http://127.0.0.1:5173",
                FRONTEND_ORIGIN
            ]
        }
    },
    allow_headers=["Content-Type", "Authorization"],
    methods=["GET", "POST", "OPTIONS"]
)
mongo = MongoClient(os.getenv("MONGODB_URI", "mongodb://localhost:27017/"))
db = mongo[os.getenv("DATABASE_NAME", "pathpilot")]
# ==========================================
# GEMINI API RETRY HANDLING
# ==========================================
class GeminiUnavailableError(Exception):
    pass


def generate_gemini_response(client, prompt):
    """
    Try the primary Gemini model first.
    If it is overloaded, automatically try the fallback model.
    """

    primary_model = os.getenv(
        "GEMINI_MODEL",
        "gemini-3.8-flash"
    )

    fallback_model = os.getenv(
        "GEMINI_FALLBACK_MODEL",
        "gemini-3.5-flash-lite"
    )

    models = list(dict.fromkeys([
        primary_model,
        fallback_model
    ]))

    last_error = None

    for model in models:

        for attempt in range(2):

            try:
                app.logger.info(
                    "Trying Gemini model: %s",
                    model
                )

                response = client.models.generate_content(
                    model=model,
                    contents=prompt
                )

                if not response.text:
                    raise ValueError(
                        "Gemini returned an empty response."
                    )

                app.logger.info(
                    "Gemini response successful using %s",
                    model
                )

                return response

            except Exception as e:

                last_error = e

                error_code = (
                    getattr(e, "code", None)
                    or getattr(e, "status_code", None)
                    or getattr(
                        getattr(e, "response", None),
                        "status_code",
                        None
                    )
                )

                try:
                    error_code = int(error_code)
                except (TypeError, ValueError):
                    error_code = None

                # Retry temporary server or capacity errors.
                if error_code in (429, 500, 502, 503, 504):

                    if attempt == 0:
                        wait_time = 2

                        app.logger.warning(
                            "%s returned error %s. "
                            "Retrying in %s seconds.",
                            model,
                            error_code,
                            wait_time
                        )

                        time.sleep(wait_time)

                    else:
                        app.logger.warning(
                            "%s unavailable after retries.",
                            model
                        )

                    continue

                # Try fallback if the primary model ID is invalid.
                if error_code == 404 and model != fallback_model:
                    app.logger.warning(
                        "Model %s unavailable. Trying fallback.",
                        model
                    )
                    break

                # Authentication and other errors should not be hidden.
                raise

    app.logger.error(
        "All configured Gemini models failed."
    )

    raise GeminiUnavailableError(
        "Gemini models are currently unavailable. "
        "Please try again shortly."
    ) from last_error

    """Generate content with Gemini and retry temporary 503 errors."""
    for attempt in range(3):
        try:
            return client.models.generate_content(
                model=os.getenv("GEMINI_MODEL", "gemini-3.8-flash"),
                contents=prompt
            )
        except Exception as e:
            error_code = (
                getattr(e, "code", None)
                or getattr(e, "status_code", None)
                or getattr(getattr(e, "response", None), "status_code", None)
            )

            if error_code == 503 and attempt < 2:
                wait_time = 2 ** (attempt + 1)
                app.logger.warning(
                    "Gemini returned 503. Retrying in %s seconds...",
                    wait_time
                )
                time.sleep(wait_time)
            elif error_code == 503:
                app.logger.error("Gemini remained unavailable after 3 attempts.")
                raise GeminiUnavailableError(
                    "Gemini is currently experiencing high demand."
                ) from e
            else:
                raise


def current_user():
    token = request.headers.get("Authorization", "").replace("Bearer ", "")
    try:
        return jwt.decode(token, app.config["SECRET_KEY"], algorithms=["HS256"])["user_id"]
    except Exception:
        return None
    
@app.get("/api/health")
def health():
    return jsonify({"status": "ok"})


@app.post("/api/register")
def register():
    data = request.get_json() or {}

    name = data.get("name", "").strip()
    email = data.get("email", "").strip().lower()
    password = data.get("password", "")

    if not name or not email or not password:
        return jsonify({"error": "All fields are required."}), 400

    if len(password) < 8:
        return jsonify({"error": "Password must contain at least 8 characters."}), 400

    if db.users.find_one({"email": email}):
        return jsonify({"error": "Email already registered. Please log in."}), 409

    user_id = str(__import__("uuid").uuid4())

    db.users.insert_one({
        "_id": user_id,
        "name": name,
        "email": email,
        "password": generate_password_hash(password),
        "created_at": datetime.now(timezone.utc)
    })

    token = jwt.encode(
        {"user_id": user_id},
        app.config["SECRET_KEY"],
        algorithm="HS256"
    )

    return jsonify({"token": token, "name": name}), 201


@app.post("/api/login")
def login():
    data = request.get_json() or {}

    email = data.get("email", "").strip().lower()
    password = data.get("password", "")

    user = db.users.find_one({"email": email})

    if not user or not check_password_hash(user["password"], password):
        return jsonify({"error": "Invalid email or password."}), 401

    token = jwt.encode(
        {"user_id": user["_id"]},
        app.config["SECRET_KEY"],
        algorithm="HS256"
    )

    return jsonify({
        "token": token,
        "name": user["name"]
    })
@app.post("/api/chat")
def chat():
    uid = current_user()

    if not uid:
        return jsonify({"error": "Please log in again."}), 401

    data = request.get_json() or {}

    question = str(data.get("message", "")).strip()

    if not question:
        return jsonify({"error": "Enter a question."}), 400

    try:
        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            return jsonify({"error": "Gemini API key is missing."}), 503

        client = genai.Client(api_key=api_key)

        # Detect quiz requests
        is_quiz = (
            "quiz" in question.lower()
            or "test me" in question.lower()
        )

        # =================================
        # QUIZ GENERATION
        # =================================

        if is_quiz:

            # Retrieve recently used questions
            previous_quizzes = list(
                db.quizzes.find(
                    {"user_id": uid},
                    {"questions.question": 1, "_id": 0}
                ).sort("created_at", -1).limit(10)
            )

            previous_questions = []

            for old_quiz in previous_quizzes:
                for old_question in old_quiz.get("questions", []):
                    previous_questions.append(
                        old_question.get("question", "")
                    )

            prompt = f"""
Create an educational quiz for a computer science student.

Student request: {question}

Return ONLY valid JSON. Do not use Markdown code fences.

Required JSON structure:

{{
  "title": "Quiz title",
  "questions": [
    {{
      "id": "q1",
      "question": "Question text",
      "options": [
        "Option A",
        "Option B",
        "Option C",
        "Option D"
      ],
      "correct_answer": 0,
      "explanation": "Explanation of the correct answer."
    }}
  ]
}}

Rules:
1. Generate the number of questions requested.
2. If no number is specified, generate 5 questions.
3. Generate a maximum of 20 questions.
4. Each question must have exactly 4 options.
5. correct_answer must be an integer from 0 to 3.
6. Questions must be accurate and educational.
7. Include an explanation for every answer.
8. Do not reveal answers outside the JSON.
9. Generate completely fresh questions.
10. Do not repeat previously used questions.
11. Avoid testing the same concept with slightly changed wording.
12. Vary question concepts, examples and scenarios.

Previously used questions to avoid:

{json.dumps(previous_questions, ensure_ascii=False)}

Generate a different quiz for this attempt.
"""

            raw_response = generate_gemini_response(client, prompt)
            raw = (raw_response.text or "").strip()

            # Remove Markdown fences
            if raw.startswith("```"):
                raw = raw.split("\n", 1)[1]
                raw = raw.rsplit("```", 1)[0].strip()

            quiz_data = json.loads(raw)

            title = quiz_data.get(
                "title",
                "Practice Quiz"
            )

            questions = quiz_data.get("questions", [])

            if not isinstance(questions, list):
                raise ValueError("Invalid quiz questions.")

            if not 1 <= len(questions) <= 20:
                raise ValueError("Invalid number of quiz questions.")

            safe_questions = []
            answer_key = {}

            # Validate questions and prevent exact repeats
            previous_normalized = {
                " ".join(q.lower().split())
                for q in previous_questions
            }

            generated_normalized = set()

            for index, q in enumerate(questions):

                if not isinstance(q, dict):
                    raise ValueError("Invalid question format.")

                question_text = str(
                    q.get("question", "")
                ).strip()

                options = q.get("options", [])
                correct = q.get("correct_answer")

                if (
                    not question_text
                    or not isinstance(options, list)
                    or len(options) != 4
                    or not all(isinstance(o, str) and o.strip() for o in options)
                    or not isinstance(correct, int)
                    or isinstance(correct, bool)
                    or correct not in range(4)
                ):
                    raise ValueError("Invalid quiz question format.")

                normalized = " ".join(
                    question_text.lower().split()
                )

                if (
                    normalized in previous_normalized
                    or normalized in generated_normalized
                ):
                    raise ValueError(
                        "Repeated question detected. Please generate another quiz."
                    )

                generated_normalized.add(normalized)

                qid = f"q{index + 1}"

                safe_questions.append({
                    "id": qid,
                    "question": question_text,
                    "options": options
                })

                answer_key[qid] = {
                    "correct_answer": correct,
                    "explanation": str(
                        q.get("explanation", "")
                    )
                }

            quiz_id = str(uuid.uuid4())

            now = datetime.now(timezone.utc)

            # Store answers securely
            db.quizzes.insert_one({
                "quiz_id": quiz_id,
                "user_id": uid,
                "title": title,
                "questions": safe_questions,
                "answer_key": answer_key,
                "created_at": now
            })

            db.messages.insert_many([
                {
                    "user_id": uid,
                    "role": "user",
                    "text": question,
                    "created_at": now
                },
                {
                    "user_id": uid,
                    "role": "assistant",
                    "text": f"Generated quiz: {title}",
                    "created_at": now
                }
            ])

            return jsonify({
                "type": "quiz",
                "answer": f"Your quiz is ready: {title}",
                "quiz": {
                    "quiz_id": quiz_id,
                    "title": title,
                    "questions": safe_questions
                }
            })

        # =================================
        # NORMAL CHATBOT RESPONSE
        # =================================

        history = list(
            db.messages.find({"user_id": uid})
            .sort("created_at", -1)
            .limit(10)
        )

        history.reverse()

        conversation = []

        for msg in history:
            if msg["role"] == "user":
                conversation.append(
                    f"Student: {msg['text']}"
                )

            elif msg["role"] == "assistant":
                conversation.append(
                    f"NEXIO: {msg['text']}"
                )

        conversation.append(
            f"Student: {question}"
        )

        prompt = f"""
You are NEXIO, an intelligent AI placement preparation
and programming assistant.

Help students with:
1. Java, Python, C, C++, JavaScript, HTML, CSS and SQL.
2. Programming explanations and debugging.
3. Technical interviews and aptitude.
4. DSA and algorithms.
5. Computer science engineering subjects.
6. Educational and career-related questions.

Use simple language.
Be friendly, accurate and student-focused.

Response rules:
1. Keep normal answers between 50 and 100 words.
2. Give direct answers.
3. Use short paragraphs and 3-5 bullet points.
4. Avoid repeating information.
5. Give one simple example when needed.
6. Provide necessary code for programming questions.
7. Explain complex topics step by step.
8. Give detailed explanations only when requested.

Formatting:
- Do not use Markdown heading symbols such as ###.
- Avoid excessive bold formatting.
- Use simple headings and numbered steps.
- Use code blocks for programming examples.

Previous conversation:
{chr(10).join(conversation)}

Now answer the student's latest question.
"""

        gemini_response = generate_gemini_response(client, prompt)
        answer = gemini_response.text or ""

        if not answer:
            answer = "Please try again."

        now = datetime.now(timezone.utc)

        db.messages.insert_many([
            {
                "user_id": uid,
                "role": "user",
                "text": question,
                "created_at": now
            },
            {
                "user_id": uid,
                "role": "assistant",
                "text": answer,
                "created_at": now
            }
        ])

        return jsonify({
            "type": "text",
            "answer": answer
        })

    except GeminiUnavailableError as e:
        return jsonify({
            "error": str(e) + " Please try again in a few moments."
        }), 503

    except Exception:
        app.logger.exception("Gemini chat or quiz generation failed")
        return jsonify({
            "error": "Unable to generate a Gemini response. Please try again."
        }), 502
@app.post("/api/quiz/submit")
def submit_quiz():
    uid = current_user()

    if not uid:
        return jsonify({"error": "Please log in again."}), 401

    data = request.get_json() or {}

    quiz_id = data.get("quiz_id")
    answers = data.get("answers")

    if not quiz_id or not isinstance(answers, dict):
        return jsonify({"error": "Invalid quiz submission."}), 400

    quiz = db.quizzes.find_one({
        "quiz_id": quiz_id,
        "user_id": uid
    })

    if not quiz:
        return jsonify({"error": "Quiz not found."}), 404

    # Prevent submitting the same quiz more than once
    existing = db.quiz_attempts.find_one({
        "quiz_id": quiz_id,
        "user_id": uid
    })

    if existing:
        return jsonify({
            "error": "This quiz has already been submitted."
        }), 409

    answer_key = quiz["answer_key"]

    if set(answers.keys()) != set(answer_key.keys()):
        return jsonify({
            "error": "Please answer every question before submitting."
        }), 400

    score = 0
    results = []

    for q in quiz["questions"]:
        qid = q["id"]
        selected = answers.get(qid)
        correct = answer_key[qid]["correct_answer"]

        if (
            not isinstance(selected, int)
            or isinstance(selected, bool)
            or selected not in range(4)
        ):
            return jsonify({"error": "Invalid answer selection."}), 400

        is_correct = selected == correct

        if is_correct:
            score += 1

        results.append({
            "question_id": qid,
            "question": q["question"],
            "selected_answer": selected,
            "correct_answer": correct,
            "is_correct": is_correct,
            "explanation": answer_key[qid]["explanation"]
        })

    total = len(answer_key)
    percentage = round((score / total) * 100, 2)

    now = datetime.now(timezone.utc)
    attended_date = now.astimezone(
        ZoneInfo("Asia/Kolkata")
    ).strftime("%d %b %Y")

    attempt = {
        "user_id": uid,
        "quiz_id": quiz_id,
        "title": quiz["title"],
        "attended_at": now,
        "attended_date": attended_date,
        "total_questions": total,
        "correct": score,
        "incorrect": total - score,
        "score": score,
        "percentage": percentage
    }

    db.quiz_attempts.insert_one(attempt)

    return jsonify({
        "message": "Quiz submitted successfully.",
        "title": quiz["title"],
        "score": score,
        "total": total,
        "correct": score,
        "incorrect": total - score,
        "percentage": percentage,
        "results": results
    })
@app.get("/api/progress")
def progress():
    uid = current_user()

    if not uid:
        return jsonify({"error": "Please log in again."}), 401

    msgs = list(
        db.messages.find(
            {"user_id": uid},
            {"role": 1, "created_at": 1}
        )
    )

    days = {
        m["created_at"]
        .astimezone(ZoneInfo("Asia/Kolkata"))
        .date()
        .isoformat()
        for m in msgs if m.get("created_at")
    }

    quiz_history = list(
        db.quiz_attempts.find(
            {"user_id": uid},
            {"_id": 0}
        ).sort("attended_at", -1)
    )

    return jsonify({
        "questions": sum(m["role"] == "user" for m in msgs),
        "replies": sum(m["role"] == "assistant" for m in msgs),
        "active_days": len(days),
        "quiz_history": quiz_history
    })

# ==========================================
# CUSTOM DAILY STUDY REMINDERS
# ==========================================

@app.get("/api/reminders/status")
def reminder_status():
    uid = current_user()

    if not uid:
        return jsonify({"error": "Please log in again."}), 401

    reminder = db.push_subscriptions.find_one({
        "user_id": uid,
        "enabled": True
    })

    return jsonify({
        "enabled": bool(reminder),
        "time": reminder.get("time", "18:00") if reminder else "18:00"
    })


@app.post("/api/reminders/subscribe")
def subscribe():
    uid = current_user()

    if not uid:
        return jsonify({"error": "Please log in again."}), 401

    data = request.get_json() or {}

    subscription = data.get("subscription")
    reminder_time = data.get("time", "")

    if not isinstance(subscription, dict) or not subscription.get("endpoint"):
        return jsonify({"error": "Missing push subscription."}), 400

    try:
        datetime.strptime(reminder_time, "%H:%M")
    except (ValueError, TypeError):
        return jsonify({"error": "Please select a valid reminder time."}), 400

    db.push_subscriptions.update_one(
        {
            "user_id": uid,
            "subscription.endpoint": subscription["endpoint"]
        },
        {
            "$set": {
                "user_id": uid,
                "subscription": subscription,
                "time": reminder_time,
                "enabled": True,
                "last_sent_date": ""
            },
            "$setOnInsert": {}
        },
        upsert=True
    )

    return jsonify({
        "message": f"Daily reminder enabled for {reminder_time}."
    })


@app.post("/api/reminders/disable")
def disable_reminder():
    uid = current_user()

    if not uid:
        return jsonify({"error": "Please log in again."}), 401

    db.push_subscriptions.update_many(
        {"user_id": uid},
        {"$set": {"enabled": False}}
    )

    return jsonify({
        "message": "Daily reminder disabled."
    })


def send_due_reminders():
    public_key = os.getenv("VAPID_PUBLIC_KEY")
    private_key = os.getenv("VAPID_PRIVATE_KEY")

    if not public_key or not private_key:
        app.logger.warning("VAPID keys missing. Reminders skipped.")
        return

    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    current_time = now.strftime("%H:%M")
    today = now.strftime("%Y-%m-%d")

    due_reminders = db.push_subscriptions.find({
        "enabled": True,
        "time": current_time,
        "last_sent_date": {"$ne": today}
    })

    for row in due_reminders:

        claimed = db.push_subscriptions.update_one(
            {
                "_id": row["_id"],
                "enabled": True,
                "last_sent_date": {"$ne": today}
            },
            {
                "$set": {
                    "last_sent_date": today
                }
            }
        )

        if claimed.modified_count != 1:
            continue

        try:
            webpush(
                subscription_info=row["subscription"],
                data=json.dumps({
                    "title": "Your study time is now!",
                    "body": "Time to start studying. Open NEXIO and achieve your daily goal! 📚",
                    "tag": "nexio-daily-study-alarm",
                    "renotify": True
                }),
                vapid_private_key=private_key,
                vapid_claims={
                    "sub": os.getenv(
                        "VAPID_CLAIMS_EMAIL",
                        "mailto:admin@example.com"
                    )
                }
            )

        except WebPushException as exc:
            app.logger.warning("Push delivery failed: %s", exc)

            response = getattr(exc, "response", None)

            if response and response.status_code in (404, 410):
                db.push_subscriptions.delete_one({
                    "_id": row["_id"]
                })


# ==========================================
# SCHEDULER — CHECK EVERY MINUTE
# ==========================================

scheduler = BackgroundScheduler(
    timezone=ZoneInfo("Asia/Kolkata")
)

scheduler.add_job(
    send_due_reminders,
    trigger="cron",
    minute="*",
    id="custom-daily-study-reminder",
    replace_existing=True,
    max_instances=1,
    coalesce=True
)

scheduler.start()


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=8000,
        debug=True,
        use_reloader=False
    )