import { DriveAssetFiles, DriveFile, VideoJob, JobStatus } from '../types';

// The application now uses the Vite proxy for backend requests in development.
// All API calls should be relative paths, now prefixed with /api.
let currentAuthStatus = false;

/**
 * Returns the base path for all backend API calls.
 * This forces 'fetch' to make requests to '/api', which are then
 * handled by the Vite proxy defined in 'vite.config.ts'.
 * @returns The API base path.
 */
function getBackendUrl(): string {
    return '/api';
}

/**
 * A robust fetch wrapper that provides detailed error messages by reading the
 * response body only once to avoid "body already read" errors.
 * @param url The endpoint URL (relative to the API base).
 * @param options The fetch options.
 * @returns The JSON response from the backend.
 */
async function robustFetch(url: string, options: RequestInit = {}): Promise<any> {
    const response = await fetch(url, options);

    // Read the response body as text ONCE. This is safe and prevents stream errors.
    const responseText = await response.text();

    if (!response.ok) {
        let errorMsg = `Backend server returned status ${response.status}: ${response.statusText}`;
        
        // Now, try to parse the text we already have.
        try {
            const errorData = JSON.parse(responseText);
            errorMsg = errorData.error || errorData.message || errorMsg;

            if (response.status === 401) {
                currentAuthStatus = false;
                errorMsg = "Session expired. Please sign in again.";
            }
        } catch (e) {
            // Parsing failed, so it's not JSON. Check if it's an HTML error page.
            if (responseText && responseText.trim().startsWith('<')) {
                errorMsg = "The backend server encountered an unexpected error and returned an HTML page instead of JSON. Please check the Python server's console logs for details.";
            } else if (responseText) {
                 errorMsg = `The backend server returned an invalid response: ${responseText}`;
            } else {
                errorMsg = "The backend server returned an invalid or unreadable response.";
            }
        }
        throw new Error(errorMsg);
    }

    // If the response was successful but the body is empty (e.g., 204 No Content), return null.
    if (!responseText) {
        return null;
    }
    
    try {
        // If we're here, the response was OK and has a body, so parse it.
        return JSON.parse(responseText);
    } catch (e) {
        console.error("Failed to parse successful JSON response:", responseText);
        throw new Error("The application received a malformed JSON response from the backend, even though the request was successful.");
    }
}


/**
 * Checks the authentication status with the backend.
 * Caches the result to avoid unnecessary network requests.
 */
export const checkAuthStatus = async (): Promise<{ authenticated: boolean }> => {
    try {
        const data = await robustFetch(`${getBackendUrl()}/check_auth`, { credentials: 'include' });
        currentAuthStatus = data.authenticated;
        return data;
    } catch (e) {
        console.error("Auth check failed, backend not running?", e);
        currentAuthStatus = false;
        // This error will be caught and displayed in the UI.
        throw new Error("Could not connect to the local backend server. Please follow the 'Backend Setup' guide and ensure the server is running.");
    }
};

/**
 * Initiates the sign-in flow via the backend.
 * Opens a popup window for the user to sign in with Google.
 */
export const login = (): Promise<boolean> => {
    return new Promise((resolve, reject) => {
        const loginWindow = window.open(`${getBackendUrl()}/login`, '_blank', 'width=500,height=600,noopener,noreferrer');
        
        const checkLoginStatus = setInterval(async () => {
            if (loginWindow && loginWindow.closed) {
                clearInterval(checkLoginStatus);
                // After popup closes, re-check auth status with the backend
                try {
                    const status = await checkAuthStatus();
                    currentAuthStatus = status.authenticated;
                    if (status.authenticated) {
                        resolve(true);
                    } else {
                        // This could happen if the user closes the popup without signing in.
                        reject(new Error("Login process was not completed."));
                    }
                } catch (error) {
                    reject(error);
                }
            } else if (!loginWindow) {
                 clearInterval(checkLoginStatus);
                 reject(new Error("Popup window was blocked by the browser. Please allow popups for this site."));
            }
        }, 500);
    });
};

/**
 * Signs the user out by calling the backend's logout endpoint.
 */
export const logout = async () => {
    try {
        // Use a standard POST request for logout for security (CSRF protection)
        await robustFetch(`${getBackendUrl()}/logout`, { method: 'POST', credentials: 'include' });
        currentAuthStatus = false;
    } catch (e) {
        console.error("Logout failed", e);
    }
};


/**
 * A helper function to make authenticated requests to our local backend.
 */
const fetchFromBackend = async (endpoint: string, options: RequestInit = {}) => {
    if (!currentAuthStatus) {
         throw new Error("User is not signed in.");
    }

    // Construct the full URL with the API prefix
    const fullUrl = `${getBackendUrl()}${endpoint}`;

    return robustFetch(fullUrl, {
        ...options,
        credentials: 'include',
        headers: {
            ...options.headers,
            'Content-Type': 'application/json',
        },
    });
};

/**
 * Lists all asset files by querying the local backend server.
 * The backend now returns a flat list of files; frontend will categorize.
 */
export const listAssetFiles = async (): Promise<DriveAssetFiles> => {
    try {
        const files: DriveFile[] = await fetchFromBackend('/list_assets', { method: 'POST' });
        
        // Categorize files on the client-side
        const assets: DriveAssetFiles = {
            audio: [], images: [], videos: [], fonts: [], music: [], figures: []
        };
        
        const categorize = (name: string): keyof DriveAssetFiles | 'unknown' => {
            const n = name.toLowerCase();
            if (n.endsWith('.mp3') || n.endsWith('.wav') || n.endsWith('.m4a')) return 'audio';
            if (n.endsWith('.png') || n.endsWith('.jpg') || n.endsWith('.jpeg') || n.endsWith('.webp')) return 'images';
            if (n.endsWith('.mp4') || n.endsWith('.mov') || n.endsWith('.mkv') || n.endsWith('.webm')) return 'videos';
            if (n.endsWith('.ttf') || n.endsWith('.otf')) return 'fonts';
            if (n.endsWith('.mid') || n.endsWith('.midi')) return 'music';
            // Assuming any video can be a figure
            if (n.endsWith('.mp4') || n.endsWith('.mov')) return 'figures';
            return 'unknown';
        };

        for (const file of files) {
            // Handle Google Drive folders
            if (file.mimeType === 'application/vnd.google-apps.folder') continue;

            const category = categorize(file.name);
            if (category !== 'unknown' && assets[category]) {
                assets[category].push(file);
                // Special case: all videos can be b-roll/figures
                if (category === 'videos') {
                    assets.figures.push(file);
                }
            }
        }

        return assets;

    } catch (error) {
        console.error("Error fetching assets from backend:", error);
        throw error; // Re-throw to be handled by the UI
    }
};

/**
 * Finds or creates a folder via the backend.
 */
export const findOrCreateFolder = async (name: string, parentId: string = 'root'): Promise<string> => {
    const { folderId } = await fetchFromBackend('/find_or_create_folder', {
        method: 'POST',
        body: JSON.stringify({ name, parentId }),
    });
    return folderId;
};

/**
 * Uploads a JSON job file to Google Drive via the backend.
 */
export const uploadJsonFile = async (content: object, filename: string, parentId: string): Promise<DriveFile> => {
    return await fetchFromBackend('/upload_json_file', {
        method: 'POST',
        body: JSON.stringify({ content, filename, parentId }),
    });
};

/**
 * Polls for job outputs by querying the backend, which in turn queries Google Drive.
 */
export const pollForJobOutputs = async (jobs: VideoJob[]): Promise<VideoJob[]> => {
    const activeJobs = jobs.filter(j => j.status === 'Pending' || j.status === 'Rendering');
    if (activeJobs.length === 0) return jobs;

    const { updatedJobs } = await fetchFromBackend('/poll_outputs', {
        method: 'POST',
        body: JSON.stringify({ jobs }), // Send current jobs to the backend for checking
    });
    return updatedJobs;
};