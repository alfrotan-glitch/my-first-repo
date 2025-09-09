
import React from 'react';

export const BackendSetupInstructions: React.FC = () => {
  return (
    <div className="w-full max-w-3xl text-left bg-gray-900/50 p-6 rounded-lg border border-gray-700 mt-6 text-sm">
      <h3 className="text-xl font-bold text-green-300 mb-3">Backend Setup Required</h3>
      <p className="text-gray-400 mb-4">
        This application requires a local Python backend to handle Google Drive authentication and file operations securely.
        Please follow the steps below to get it running.
      </p>

      <div className="space-y-4 text-xs text-gray-300" dir="ltr">
          <div className="p-4 bg-gray-800 rounded-lg">
              <p className="font-bold text-green-300 text-base">Step 1: Get Your Google Credentials</p>
              <ol className="list-decimal list-inside mt-2 space-y-2 text-gray-400">
                  <li>Go to the <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">Google Cloud Credentials page</a>.</li>
                  <li>Click <b>+ CREATE CREDENTIALS</b> and choose <b>OAuth client ID</b>.</li>
                  <li>For <b>Application type</b>, select <b>Web application</b>.</li>
                  <li>Give it a name (e.g., "VideoRobot Local Backend").</li>
                  <li>Under <b>Authorized redirect URIs</b>, click <b>ADD URI</b> and enter: <code className="bg-gray-700 p-1 rounded-sm text-green-300 select-all">http://127.0.0.1:5001/callback</code></li>
                  <li>Click <b>CREATE</b>. A popup will show your Client ID and Secret. Close it.</li>
                  <li>Find your newly created credential in the list and click the <b>Download JSON</b> icon on the right.</li>
                  <li>Rename the downloaded file to <code className="bg-gray-700 p-1 rounded-sm text-green-300 select-all">client_secrets.json</code> and place it in the <code className="bg-gray-700 p-1 rounded-sm">renderer-backend</code> folder.</li>
              </ol>
          </div>
          <div className="p-4 bg-gray-800 rounded-lg">
              <p className="font-bold text-green-300 text-base">Step 2: Run the Backend Server</p>
              <ol className="list-decimal list-inside mt-2 space-y-2 text-gray-400">
                  <li>Open a terminal or command prompt.</li>
                  <li>Navigate to the <code className="bg-gray-700 p-1 rounded-sm">renderer-backend</code> folder.</li>
                  <li>Install packages (only needed once): <code className="block bg-gray-800 p-1 mt-1 rounded-sm text-gray-300 select-all">pip install -r requirements.txt</code></li>
                  <li>Run the server: <code className="block bg-gray-800 p-1 mt-1 rounded-sm text-gray-300 select-all">python main.py</code></li>
                  <li>You should see a message like <code className="bg-gray-700 p-1 rounded-sm text-green-300">* Running on http://127.0.0.1:5001</code>. Keep this terminal open.</li>
                  <li>Once running, refresh this page and click the "Sign In with Google" button above.</li>
              </ol>
          </div>
          <p className="text-gray-500 mt-4">For more advanced deployment options (e.g., to a cloud service), see the project's documentation.</p>
      </div>
    </div>
  );
};