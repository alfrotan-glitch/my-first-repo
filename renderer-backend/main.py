# -*- coding: utf-8 -*-
"""
VideoRobot Backend (Flask + Google Drive)
Clean, UTF-8, dev-safe version aligned with OAuth, CORS, and Drive traversal.
"""

import os
import io
import json
from typing import Dict, List, Optional

from flask import Flask, request, redirect, session, jsonify, render_template
from flask_cors import CORS

import google.oauth2.credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from googleapiclient.http import MediaIoBaseUpload
from googleapiclient.errors import HttpError

# ------------------------------------------------------------------------------
# Configuration
# ------------------------------------------------------------------------------

app = Flask(__name__)
# IMPORTANT: in production use a strong random secret from env/secret store
app.secret_key = os.environ.get('FLASK_SECRET_KEY', 'dev-secret-key-is-not-safe')
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'

# CORS: allow only local dev UIs
CORS(app, supports_credentials=True, origins=[
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://localhost:5173",  # optional for flexibility
    "http://localhost:5174",
])

# Google OAuth
CLIENT_SECRETS_FILE = "client_secrets.json"
SCOPES = ['https://www.googleapis.com/auth/drive']
REDIRECT_URI = "http://127.0.0.1:5001/callback"

# Dev-only: allow OAuth over HTTP
if not os.environ.get('OAUTHLIB_INSECURE_TRANSPORT'):
    os.environ['OAUTHLIB_INSECURE_TRANSPORT'] = '1'

# ------------------------------------------------------------------------------
# Helpers
# ------------------------------------------------------------------------------

def credentials_to_dict(credentials) -> Dict:
    return {
        'token': credentials.token,
        'refresh_token': credentials.refresh_token,
        'token_uri': credentials.token_uri,
        'client_id': credentials.client_id,
        'client_secret': credentials.client_secret,
        'scopes': credentials.scopes
    }

def get_drive_service():
    """Return Drive v3 service if user is authenticated, else None."""
    creds_dict = session.get('credentials')
    if not creds_dict:
        return None
    credentials = google.oauth2.credentials.Credentials(**creds_dict)
    return build('drive', 'v3', credentials=credentials, cache_discovery=False)

def find_folder_id(drive_service, folder_name: str, parent_id: str = 'root') -> Optional[str]:
    """Find a folder by name under parent (case-insensitive match)."""
    try:
        resp = drive_service.files().list(
            q=f"mimeType='application/vnd.google-apps.folder' and '{parent_id}' in parents and trashed=false",
            spaces='drive',
            fields='files(id,name)',
            supportsAllDrives=True,
            includeItemsFromAllDrives=True
        ).execute()
        needle = folder_name.strip().lower()
        for f in resp.get('files', []):
            if f['name'].strip().lower() == needle:
                return f['id']
        return None
    except HttpError:
        return None

def list_folder_files_recursive(drive_service, folder_id: str) -> List[Dict]:
    """List files recursively under a folder."""
    files = []
    page_token = None
    while True:
        resp = drive_service.files().list(
            q=f"'{folder_id}' in parents and trashed=false",
            spaces='drive',
            fields='nextPageToken, files(id,name,mimeType,createdTime,webViewLink,webContentLink)',
            supportsAllDrives=True,
            includeItemsFromAllDrives=True,
            pageToken=page_token
        ).execute()
        for item in resp.get('files', []):
            if item['mimeType'] == 'application/vnd.google-apps.folder':
                files.extend(list_folder_files_recursive(drive_service, item['id']))
            else:
                files.append(item)
        page_token = resp.get('nextPageToken')
        if not page_token:
            break
    return files

def categorize_by_extension(name: str) -> str:
    n = name.lower()
    if n.endswith(('.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg')): return 'audio'
    if n.endswith(('.mp4', '.mov', '.mkv', '.webm', '.avi')): return 'videos'
    if n.endswith(('.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif')): return 'images'
    if n.endswith(('.ttf', '.otf', '.woff', '.woff2')): return 'fonts'
    if n.endswith(('.mid', '.midi')): return 'music'
    if n.endswith(('.fig', '.ai', '.eps', '.psd')): return 'figures'
    return 'unknown'

# ------------------------------------------------------------------------------
# Routes
# ------------------------------------------------------------------------------

@app.route('/')
def index():
    # If a local template exists, render it; otherwise return a simple health message.
    tpl_path = os.path.join(os.path.dirname(__file__), 'templates', 'index.html')
    if os.path.exists(tpl_path):
        return render_template('index.html')
    return "Backend Health Check: OK"

@app.route('/login')
def login():
    if not os.path.exists(CLIENT_SECRETS_FILE):
        return jsonify({"error": f"{CLIENT_SECRETS_FILE} not found in renderer-backend"}), 500

    flow = Flow.from_client_secrets_file(
        CLIENT_SECRETS_FILE,
        scopes=SCOPES,
        redirect_uri=REDIRECT_URI
    )
    authorization_url, state = flow.authorization_url(
        access_type='offline',
        include_granted_scopes='true',
        prompt='consent'
    )
    session['state'] = state
    return redirect(authorization_url)

@app.route('/callback')
def callback():
    saved_state = session.get('state')
    incoming_state = request.args.get('state')

    if not saved_state or saved_state != incoming_state:
        # stale session or multiple login tabs; ask for clean login
        return jsonify({"error": "Missing/invalid OAuth state. Please /logout then /login again."}), 400

    flow = Flow.from_client_secrets_file(
        CLIENT_SECRETS_FILE,
        scopes=SCOPES,
        state=saved_state,
        redirect_uri=REDIRECT_URI
    )
    flow.fetch_token(authorization_response=request.url)

    creds = flow.credentials
    session['credentials'] = credentials_to_dict(creds)

    # simple success page that can auto-close
    return """
    <html><head><title>Authentication successful</title></head>
    <body>
      <h1>Authentication successful</h1>
      <p>You can close this window.</p>
      <script>window.close();</script>
    </body></html>
    """

@app.route('/logout', methods=['GET', 'POST'])
def logout():
    session.pop('credentials', None)
    session.pop('state', None)
    return jsonify({"message": "Successfully logged out"}), 200

@app.route('/check_auth')
def check_auth():
    return jsonify({"authenticated": 'credentials' in session})

@app.route('/find_or_create_folder', methods=['POST'])
def find_or_create_folder():
    drive_service = get_drive_service()
    if not drive_service:
        return jsonify({"error": "User not authenticated"}), 401

    data = request.get_json() or {}
    name = data.get('name')
    parent_id = data.get('parentId', 'root')

    if not name:
        return jsonify({"error": "Missing 'name'"}), 400

    folder_id = find_folder_id(drive_service, name, parent_id)
    if folder_id:
        return jsonify({"folderId": folder_id})

    try:
        meta = {'name': name, 'mimeType': 'application/vnd.google-apps.folder', 'parents': [parent_id]}
        folder = drive_service.files().create(
            body=meta, fields='id',
            supportsAllDrives=True
        ).execute()
        return jsonify({"folderId": folder.get('id')})
    except HttpError as e:
        return jsonify({"error": f"Failed to create folder: {e}"}), 500

@app.route('/upload_json_file', methods=['POST'])
def upload_json_file():
    drive_service = get_drive_service()
    if not drive_service:
        return jsonify({"error": "User not authenticated"}), 401

    data = request.get_json() or {}
    content = data.get('content')
    filename = data.get('filename')
    parent_id = data.get('parentId')

    if not (content and filename and parent_id):
        return jsonify({"error": "Missing content/filename/parentId"}), 400

    try:
        buf = io.BytesIO(json.dumps(content, ensure_ascii=False, indent=2).encode('utf-8'))
        media = MediaIoBaseUpload(buf, mimetype='application/json', resumable=True)
        meta = {'name': filename, 'parents': [parent_id]}
        f = drive_service.files().create(
            body=meta,
            media_body=media,
            fields='id,name,webViewLink,webContentLink,createdTime',
            supportsAllDrives=True
        ).execute()
        return jsonify(f)
    except HttpError as e:
        return jsonify({"error": f"Failed to upload file: {e}"}), 500

@app.route('/list_assets', methods=['POST'])
def list_assets():
    drive_service = get_drive_service()
    if not drive_service:
        return jsonify({"error": "User not authenticated"}), 401

    try:
        root_id = find_folder_id(drive_service, 'VideoRobot')
        if not root_id:
            return jsonify({"error": "'VideoRobot' folder not found in your Google Drive."}), 404

        assets_id = find_folder_id(drive_service, 'Assets', root_id)
        if not assets_id:
            return jsonify({"error": "'Assets' folder not found inside 'VideoRobot'."}), 404

        # Prepare buckets
        buckets = {
            "audio": [], "images": [], "videos": [], "fonts": [], "music": [], "figures": [],
            "unknown": []
        }

        # Direct files in Assets root
        root_files = drive_service.files().list(
            q=f"'{assets_id}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'",
            spaces='drive',
            fields='files(id,name,mimeType,createdTime,webViewLink,webContentLink)',
            supportsAllDrives=True,
            includeItemsFromAllDrives=True
        ).execute().get('files', [])
        for f in root_files:
            cat = categorize_by_extension(f['name'])
            buckets[cat].append(f)

        # Top-level subfolders of Assets
        subfolders = drive_service.files().list(
            q=f"'{assets_id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false",
            spaces='drive',
            fields='files(id,name)',
            supportsAllDrives=True,
            includeItemsFromAllDrives=True
        ).execute().get('files', [])

        # Recursively ingest each subfolder and categorize by extension
        for folder in subfolders:
            files = list_folder_files_recursive(drive_service, folder['id'])
            for f in files:
                cat = categorize_by_extension(f['name'])
                buckets[cat].append(f)

        # Also collect Outputs summary
        outputs_id = find_folder_id(drive_service, 'Outputs', root_id)
        outputs = []
        if outputs_id:
            outputs = drive_service.files().list(
                q=f"'{outputs_id}' in parents and trashed=false",
                spaces='drive',
                fields='files(id,name,createdTime,webViewLink,webContentLink)',
                supportsAllDrives=True,
                includeItemsFromAllDrives=True
            ).execute().get('files', [])

        return jsonify({
            "counts": {k: len(v) for k, v in buckets.items()},
            "groups": buckets,
            "outputs_count": len(outputs),
            "outputs": outputs[:50]
        })

    except HttpError as e:
        return jsonify({"error": str(e)}), 500
    except Exception:
        return jsonify({"error": "An internal server error occurred while listing assets."}), 500

@app.route('/poll_outputs', methods=['POST'])
def poll_outputs():
    drive_service = get_drive_service()
    if not drive_service:
        return jsonify({"error": "User not authenticated"}), 401

    data = request.get_json() or {}
    jobs = data.get('jobs', [])
    updated_jobs = []

    try:
        root_id = find_folder_id(drive_service, 'VideoRobot')
        outputs_id = find_folder_id(drive_service, 'Outputs', root_id) if root_id else None
        if not outputs_id:
            return jsonify({"updatedJobs": jobs})

        for job in jobs:
            status = job.get('status')
            if status in ('Ready', 'Error'):
                updated_jobs.append(job)
                continue

            jid = job.get('id')
            if not jid:
                updated_jobs.append(job)
                continue

            resp = drive_service.files().list(
                q=f"name contains '{jid}' and '{outputs_id}' in parents and trashed=false",
                spaces='drive',
                fields='files(id,name,webViewLink,webContentLink,createdTime)',
                supportsAllDrives=True,
                includeItemsFromAllDrives=True
            ).execute()
            files = resp.get('files', [])

            output_file = next((f for f in files if f['name'].lower().endswith('.mp4')), None)
            log_file    = next((f for f in files if f['name'].lower().endswith('.log')), None)
            err_file    = next((f for f in files if f['name'].lower().endswith('.error')), None)
            qa_file     = next((f for f in files if f['name'].lower().endswith('.qa.json')), None)

            if err_file:
                job['status'] = 'Error'
                job['logFile'] = err_file
            elif output_file:
                job['status'] = 'Ready'
                job['outputFile'] = output_file
                if log_file: job['logFile'] = log_file
                if qa_file:  job['qaFile']  = qa_file
            elif log_file:
                # Optional: tail the log to detect ERROR quickly
                try:
                    content = drive_service.files().get_media(fileId=log_file['id']).execute()
                    tail = content[-4096:].upper() if isinstance(content, (bytes, bytearray)) else b""
                    if b"ERROR" in tail:
                        job['status'] = 'Error'
                        job['logFile'] = log_file
                    else:
                        job['status'] = 'Rendering'
                        job['logFile'] = log_file
                except Exception:
                    job['status'] = 'Rendering'
                    job['logFile'] = log_file
            else:
                job['status'] = status or 'Pending'

            updated_jobs.append(job)

        return jsonify({"updatedJobs": updated_jobs})
    except HttpError:
        # Return original jobs to avoid state loss
        return jsonify({"updatedJobs": jobs})
    except Exception:
        return jsonify({"updatedJobs": jobs})

# ------------------------------------------------------------------------------
# Entrypoint
# ------------------------------------------------------------------------------

if __name__ == '__main__':
    # Bind to 127.0.0.1 to match OAuth redirect and avoid host mismatches
    app.run(host='127.0.0.1', port=5001, debug=True)
