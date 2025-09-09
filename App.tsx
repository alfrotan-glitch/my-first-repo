import React, { useState, useCallback, useEffect, useMemo, useRef, useReducer } from 'react';
import { VideoOptions, QAReport, CaptionStylePreset, AISuggestion, VocabLevel, VocabWord, AIChapter, AIMetadata, AIFiguresConfig, ManualFiguresConfig, SemanticFigureStyle, SemanticFigureDensity, SemanticFigureInterpretation, StoryboardScene, RenderProgressCallback, AppMode, DriveAssetFiles, VideoJob, JobStatus } from './types';
import { DEFAULT_VIDEO_OPTIONS, CAPTION_STYLE_PRESETS, FREE_STICKER_LIBRARY, VOCABULARY_LIBRARY } from './constants';
import { generateVideo, runSmokeTest, generateScriptFromTopic, generateBackgroundImage, analyzeScriptForSuggestions, harmonizeColors, generateStyleFromTopic, generateVocabularyList, generateChapters, generateMetadata, generateQuickPreview } from './services/videoService';
import * as driveService from './services/driveService';
import Accordion from './components/Accordion';
import { Dropdown, Slider, RadioGroup, Checkbox, TextArea, Input, ColorPicker } from './components/Control';
import SearchableDropdown from './components/SearchableDropdown';
import { BackendSetupInstructions } from './components/BackendSetupInstructions';

type UserPresets = Record<string, VideoOptions>;

// --- State Management with useReducer ---

type State = {
    options: VideoOptions;
    isLoading: boolean;
    statusMessage: string;
    videoUrl: string | null;
    qaReport: QAReport | null;
    storyboard: StoryboardScene[];
    activePreset: string;
    generatedBgPreview: string | null;
    jobs: VideoJob[];
};

type Action =
    | { type: 'SET_OPTIONS'; payload: VideoOptions }
    | { type: 'UPDATE_OPTION'; payload: { key: keyof VideoOptions; value: any } }
    | { type: 'UPDATE_VOCAB_HIGHLIGHT'; payload: { level: VocabLevel; key: 'enabled' | 'color'; value: boolean | string } }
    | { type: 'UPDATE_AI_FIGURES'; payload: { key: keyof AIFiguresConfig; value: any } }
    | { type: 'UPDATE_MANUAL_FIGURES'; payload: { key: keyof ManualFiguresConfig; value: any } }
    | { type: 'SET_LOADING'; payload: { loading: boolean, message?: string } }
    | { type: 'SET_STATUS'; payload: string }
    | { type: 'SET_VIDEO_RESULT'; payload: { videoUrl: string | null; qaReport: QAReport | null; storyboard: StoryboardScene[]; script: string; } }
    | { type: 'SET_ACTIVE_PRESET'; payload: string }
    | { type: 'SET_BG_PREVIEW'; payload: string | null }
    | { type: 'ADD_JOB'; payload: VideoJob }
    | { type: 'SET_JOBS'; payload: VideoJob[] }
    | { type: 'UPDATE_JOB_STATUS'; payload: { jobId: string; status: JobStatus, updates?: Partial<VideoJob> } };


const initialState: State = {
    options: DEFAULT_VIDEO_OPTIONS,
    isLoading: false,
    statusMessage: "Initializing...",
    videoUrl: null,
    qaReport: null,
    storyboard: [],
    activePreset: 'Default',
    generatedBgPreview: null,
    jobs: [],
};

function reducer(state: State, action: Action): State {
    switch (action.type) {
        case 'SET_OPTIONS':
            return { ...state, options: action.payload, activePreset: 'Custom' };
        case 'UPDATE_OPTION':
            return {
                ...state,
                options: { ...state.options, [action.payload.key]: action.payload.value },
                activePreset: 'Custom'
            };
        case 'UPDATE_VOCAB_HIGHLIGHT':
            return {
                ...state,
                activePreset: 'Custom',
                options: {
                    ...state.options,
                    vocabHighlights: {
                        ...state.options.vocabHighlights,
                        [action.payload.level]: {
                            ...state.options.vocabHighlights[action.payload.level],
                            [action.payload.key]: action.payload.value,
                        },
                    },
                },
            };
        case 'UPDATE_AI_FIGURES':
             return {
                ...state,
                activePreset: 'Custom',
                options: {
                    ...state.options,
                    aiFiguresConfig: {
                        ...state.options.aiFiguresConfig,
                        [action.payload.key]: action.payload.value,
                    },
                },
            };
         case 'UPDATE_MANUAL_FIGURES':
             return {
                ...state,
                activePreset: 'Custom',
                options: {
                    ...state.options,
                    manualFiguresConfig: {
                        ...state.options.manualFiguresConfig,
                        [action.payload.key]: action.payload.value,
                    },
                },
            };
        case 'SET_LOADING':
            const status = action.payload.message || (action.payload.loading ? "Working..." : state.statusMessage);
            return { ...state, isLoading: action.payload.loading, statusMessage: status };
        case 'SET_STATUS':
            return { ...state, statusMessage: action.payload };
        case 'SET_VIDEO_RESULT':
            return { 
                ...state, 
                videoUrl: action.payload.videoUrl, 
                qaReport: action.payload.qaReport, 
                storyboard: action.payload.storyboard,
                statusMessage: action.payload.script,
            };
        case 'SET_ACTIVE_PRESET':
            return { ...state, activePreset: action.payload };
        case 'SET_BG_PREVIEW':
            return { ...state, generatedBgPreview: action.payload };
        case 'ADD_JOB':
            return { ...state, jobs: [action.payload, ...state.jobs] };
        case 'SET_JOBS':
            return { ...state, jobs: action.payload };
        case 'UPDATE_JOB_STATUS':
            return {
                ...state,
                jobs: state.jobs.map(j => j.id === action.payload.jobId ? { ...j, status: action.payload.status, ...action.payload.updates } : j)
            };
        default:
            return state;
    }
}

// --- Debouncing Hook for Performance ---
const useDebouncedCallback = (callback: (...args: any[]) => void, delay: number) => {
    const timeoutRef = useRef<number | null>(null);

    useEffect(() => {
        // Cleanup timeout on unmount
        return () => {
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
            }
        };
    }, []);

    const debouncedCallback = (...args: any[]) => {
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
        }
        timeoutRef.current = window.setTimeout(() => {
            callback(...args);
        }, delay);
    };

    return debouncedCallback;
};

const QA_CHECKLIST_ITEMS = [
    "Script spelling and grammar confirmed.",
    "Caption placement and timing reviewed in preview.",
    "Audio levels are balanced (if applicable).",
    "Visual elements (background, figures) are correct.",
];

const PIPELINE_STEPS = [
    "1. Inputs & Script",
    "2. Style & Visuals",
    "3. AI Assistant",
];


const App: React.FC = () => {
    const [state, dispatch] = useReducer(reducer, initialState);
    const { options, isLoading, statusMessage, videoUrl, qaReport, storyboard, activePreset, generatedBgPreview, jobs } = state;
    
    // --- State for App Initialization ---
    const [initializationError, setInitializationError] = useState<string | null>(null);
    const [isAppReady, setIsAppReady] = useState(false);

    // State for Google Drive Integration
    const [isSignedIn, setIsSignedIn] = useState(false);
    const [isSigningIn, setIsSigningIn] = useState(false);
    const [isFetchingAssets, setIsFetchingAssets] = useState(false);
    const [driveAssets, setDriveAssets] = useState<DriveAssetFiles | null>(null);

    // State for App Mode
    const [appMode, setAppMode] = useState<AppMode>('Quick');

    // State for Pipeline UI
    const [activeStep, setActiveStep] = useState(1);
    
    // State for Configuration Presets
    const [userPresets, setUserPresets] = useState<UserPresets>({});
    const [newPresetName, setNewPresetName] = useState('');
    
    // State for Sticker Library
    const [stickerSearch, setStickerSearch] = useState('');
    const [manualFiguresSearch, setManualFiguresSearch] = useState('');

    // State for AI Co-Pilot Features
    const [scriptTopic, setScriptTopic] = useState('');
    const [isGeneratingScript, setIsGeneratingScript] = useState(false);
    const [bgPrompt, setBgPrompt] = useState('');
    const [isGeneratingBg, setIsGeneratingBg] = useState(false);
    const [aiSuggestions, setAiSuggestions] = useState<AISuggestion[]>([]);
    const [isAnalyzingScript, setIsAnalyzingScript] = useState(false);
    const [isHarmonizing, setIsHarmonizing] = useState(false);
    const [dynamicVocabulary, setDynamicVocabulary] = useState<VocabWord[]>(VOCABULARY_LIBRARY);
    const [vocabTopic, setVocabTopic] = useState('');
    const [isGeneratingVocab, setIsGeneratingVocab] = useState(false);
    const [chapters, setChapters] = useState<AIChapter[]>([]);
    const [isGeneratingChapters, setIsGeneratingChapters] = useState(false);
    const [metadata, setMetadata] = useState<AIMetadata | null>(null);
    const [isGeneratingMetadata, setIsGeneratingMetadata] = useState(false);

    // --- Quick Mode State ---
    const [quickModeTopic, setQuickModeTopic] = useState('');
    const [quickModeAspect, setQuickModeAspect] = useState<'9:16' | '1:1' | '16:9'>('9:16');
    const [isQuickModeRunning, setIsQuickModeRunning] = useState(false);
    const [quickModeStatus, setQuickModeStatus] = useState<string[]>([]);
    const [lastQuickGenOptions, setLastQuickGenOptions] = useState<VideoOptions | null>(null);


    // --- Dynamic Scaling for Live Preview ---
    const previewContainerRef = useRef<HTMLDivElement>(null);
    const [previewScale, setPreviewScale] = useState(0.5); // Default scale

    useEffect(() => {
        const observer = new ResizeObserver(entries => {
            const entry = entries[0];
            if (entry) {
                const containerWidth = entry.contentRect.width;
                if (containerWidth === 0) return;
                const baseWidth = 1080;
                setPreviewScale(containerWidth / baseWidth);
            }
        });
        const currentRef = previewContainerRef.current;
        if (currentRef) observer.observe(currentRef);
        return () => { if (currentRef) observer.unobserve(currentRef); };
    }, []);

    useEffect(() => {
        // Check authentication status with the backend on initial load
        driveService.checkAuthStatus().then(status => {
            setIsSignedIn(status.authenticated);
            if (status.authenticated) {
                dispatch({ type: 'SET_STATUS', payload: "Ready." });
            } else {
                 dispatch({ type: 'SET_STATUS', payload: "Ready. Connect to Google Drive to begin." });
            }
        }).catch(err => {
            console.error("Initialization Error:", err);
            setInitializationError(err.message);
        }).finally(() => {
             setIsAppReady(true);
             try {
                // Load saved data after successful initialization
                const savedPresets = localStorage.getItem('videoRobotUserPresets');
                if (savedPresets) setUserPresets(JSON.parse(savedPresets));
                const savedJobs = localStorage.getItem('videoRobotJobs');
                if(savedJobs) {
                     const parsedJobs = JSON.parse(savedJobs);
                     if (Array.isArray(parsedJobs)) {
                        dispatch({ type: 'SET_JOBS', payload: parsedJobs });
                     }
                }
            } catch (error) {
                console.error("Failed to load data from localStorage:", error);
            }
        });
    }, []);

    // Save jobs to localStorage whenever they change
    useEffect(() => {
        try {
            if (jobs.length > 0) {
                 localStorage.setItem('videoRobotJobs', JSON.stringify(jobs));
            }
        } catch (error) {
            console.error("Failed to save jobs to localStorage:", error);
        }
    }, [jobs]);

    const hasActiveJobs = useMemo(() => jobs.some(j => j.status === 'Pending' || j.status === 'Rendering'), [jobs]);

    useEffect(() => {
        if (!hasActiveJobs || !isSignedIn) return;

        const intervalId = setInterval(async () => {
            try {
                const updatedJobs = await driveService.pollForJobOutputs(jobs);
                if (JSON.stringify(updatedJobs) !== JSON.stringify(jobs)) {
                    dispatch({ type: 'SET_JOBS', payload: updatedJobs });
                }
            } catch (error) {
                console.error("Polling for job status failed:", error);
                const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
                let displayMessage = `⚠️ Polling failed: ${errorMessage}`;
                if (errorMessage.toLowerCase().includes("internal") || errorMessage.toLowerCase().includes("unexpected")) {
                    displayMessage += "\nPlease check the logs of your local Python server for details.";
                }
                dispatch({ type: 'SET_STATUS', payload: displayMessage });
            }
        }, 15000); // Poll every 15 seconds

        return () => clearInterval(intervalId);
    }, [hasActiveJobs, isSignedIn, jobs]);


    const fetchAssets = useCallback(async () => {
        setIsFetchingAssets(true);
        dispatch({ type: 'SET_STATUS', payload: '🔍 Scanning your Google Drive for assets via local server...' });
        try {
            const assets = await driveService.listAssetFiles();
            setDriveAssets(assets);
            dispatch({ type: 'SET_STATUS', payload: '✅ Assets loaded successfully from Google Drive.' });
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
            let displayMessage = `❌ Error loading assets: ${errorMessage}`;
            if (errorMessage.toLowerCase().includes("internal") || errorMessage.toLowerCase().includes("unexpected")) {
                 displayMessage += "\nPlease check the logs of your local Python server for details.";
            }
            dispatch({ type: 'SET_STATUS', payload: displayMessage });
            setIsSignedIn(false); // Assume sign-out on asset fetch error
            console.error(error);
        } finally {
            setIsFetchingAssets(false);
        }
    }, []);

    useEffect(() => {
        if (isSignedIn && isAppReady) {
            fetchAssets();
        }
    }, [isSignedIn, isAppReady, fetchAssets]);

    const handleSignIn = async () => {
        setIsSigningIn(true);
        setInitializationError(null);
        try {
            const success = await driveService.login();
            setIsSignedIn(success);
            if (!success) {
                 setInitializationError("Login process was not completed.");
            }
        } catch (error) {
            console.error('Sign-in error:', error);
            const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
            setInitializationError(`Google Sign-In failed.\n\nDetails: ${errorMessage}`);
        } finally {
            setIsSigningIn(false);
        }
    };

    const handleSignOut = async () => {
        await driveService.logout();
        setIsSignedIn(false);
        setDriveAssets(null);
        dispatch({ type: 'SET_STATUS', payload: 'Signed out from Google Drive.' });
    };

    // --- Debounced handler for high-frequency updates ---
    const debouncedDispatch = useDebouncedCallback((action: Action) => dispatch(action), 300);

    const handleOptionChange = useCallback((key: keyof VideoOptions, value: any) => {
        dispatch({ type: 'UPDATE_OPTION', payload: { key, value } });
    }, []);

    const debouncedHandleChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const { name, value, type } = e.target;
        let processedValue: string | number | boolean = value;
        if (type === 'range' || (e.target as HTMLInputElement).type === 'number') {
            processedValue = parseFloat(value);
        }
        debouncedDispatch({ type: 'UPDATE_OPTION', payload: { key: name as keyof VideoOptions, value: processedValue } });
    }, [debouncedDispatch]);

    const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const { name, value, type } = e.target;
        let processedValue: string | number | boolean = value;
        if (type === 'checkbox') {
            processedValue = (e.target as HTMLInputElement).checked;
        } else if (type === 'range' || (e.target as HTMLInputElement).type === 'number') {
            processedValue = parseFloat(value);
        }
        
        if (name === 'bgFilename' && value !== 'AI Generated') {
            dispatch({ type: 'SET_BG_PREVIEW', payload: null });
            handleOptionChange('generatedBgUrl', null);
        }
        handleOptionChange(name as keyof VideoOptions, processedValue);
    }, [handleOptionChange]);
    
    const handleSearchableDropdownChange = useCallback((name: string, value: string) => {
        if (name === 'bgFilename' && value !== 'AI Generated') {
            dispatch({ type: 'SET_BG_PREVIEW', payload: null });
            handleOptionChange('generatedBgUrl', null);
        }
        handleOptionChange(name as keyof VideoOptions, value);
    }, [handleOptionChange]);


    const handleSavePreset = () => {
        if (!newPresetName.trim()) {
            dispatch({ type: 'SET_STATUS', payload: "⚠️ Please enter a name for your preset." });
            return;
        }
        const newPresets = { ...userPresets, [newPresetName]: options };
        setUserPresets(newPresets);
        localStorage.setItem('videoRobotUserPresets', JSON.stringify(newPresets));
        setNewPresetName('');
        dispatch({ type: 'SET_ACTIVE_PRESET', payload: newPresetName });
        dispatch({ type: 'SET_STATUS', payload: `✅ Preset '${newPresetName}' saved!` });
    };

    const handleLoadPreset = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const presetName = e.target.value;
        dispatch({ type: 'SET_ACTIVE_PRESET', payload: presetName });
        if (presetName === 'Default') {
            dispatch({ type: 'SET_OPTIONS', payload: DEFAULT_VIDEO_OPTIONS });
            dispatch({ type: 'SET_BG_PREVIEW', payload: null });
        } else if (userPresets[presetName]) {
            const loadedOptions = userPresets[presetName];
            dispatch({ type: 'SET_OPTIONS', payload: loadedOptions });
            dispatch({ type: 'SET_BG_PREVIEW', payload: loadedOptions.generatedBgUrl });
        }
    };

    const handleDeletePreset = () => {
        if (activePreset === 'Default' || !userPresets[activePreset]) {
            dispatch({ type: 'SET_STATUS', payload: "⚠️ Cannot delete the default preset." });
            return;
        }
        if (window.confirm(`Are you sure you want to delete the preset '${activePreset}'?`)) {
            const newPresets = { ...userPresets };
            delete newPresets[activePreset];
            setUserPresets(newPresets);
            localStorage.setItem('videoRobotUserPresets', JSON.stringify(newPresets));
            dispatch({ type: 'SET_ACTIVE_PRESET', payload: 'Default' });
            dispatch({ type: 'SET_OPTIONS', payload: DEFAULT_VIDEO_OPTIONS });
            dispatch({ type: 'SET_BG_PREVIEW', payload: null });
        }
    };
    
    const handleVocabChange = useCallback((level: VocabLevel, key: 'enabled' | 'color', value: boolean | string) => {
        dispatch({ type: 'UPDATE_VOCAB_HIGHLIGHT', payload: { level, key, value } });
    }, []);

    const handleAIFigureConfigChange = useCallback((key: keyof AIFiguresConfig, value: any) => {
        dispatch({ type: 'UPDATE_AI_FIGURES', payload: { key, value } });
    }, []);

    const handleManualFigureConfigChange = useCallback((key: keyof ManualFiguresConfig, value: any) => {
        dispatch({ type: 'UPDATE_MANUAL_FIGURES', payload: { key, value } });
    }, []);

    const debouncedAIFigureBriefChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        debouncedDispatch({ type: 'UPDATE_AI_FIGURES', payload: { key: 'creativeBrief', value: e.target.value } });
    }, [debouncedDispatch]);
    
    const handleManualVideoToggle = (videoName: string) => {
        const newSelection = options.manualFiguresConfig.selectedVideos.includes(videoName)
            ? options.manualFiguresConfig.selectedVideos.filter(name => name !== videoName)
            : [...options.manualFiguresConfig.selectedVideos, videoName];
        handleManualFigureConfigChange('selectedVideos', newSelection);
    };


    const handlePresetChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const presetName = e.target.value as CaptionStylePreset;
        const preset = CAPTION_STYLE_PRESETS[presetName];
        const updatedOptions: VideoOptions = {
            ...options,
            captionStylePreset: presetName, ...preset
        };
        dispatch({type: 'SET_OPTIONS', payload: updatedOptions});
    }, [options]);

    const handleStickerToggle = (stickerId: string) => {
        const newSelection = options.selectedStickers.includes(stickerId)
            ? options.selectedStickers.filter(id => id !== stickerId)
            : [...options.selectedStickers, stickerId];
        handleOptionChange('selectedStickers', newSelection);
    };

    const filteredStickers = useMemo(() => {
        if (!stickerSearch.trim()) return FREE_STICKER_LIBRARY;
        const lowercasedSearch = stickerSearch.toLowerCase();
        return FREE_STICKER_LIBRARY.filter(sticker => 
            sticker.tags.some(tag => tag.toLowerCase().includes(lowercasedSearch)) ||
            sticker.emoji.includes(lowercasedSearch)
        );
    }, [stickerSearch]);


    const handleSubmit = useCallback(async (isSmokeTest = false) => {
        dispatch({ type: 'SET_LOADING', payload: { loading: true, message: isSmokeTest ? "🚬 Running smoke test..." : "🚀 Preparing job..." } });
        dispatch({ type: 'SET_VIDEO_RESULT', payload: { videoUrl: null, qaReport: null, storyboard: [], script: isSmokeTest ? "🚬 Running smoke test..." : "🚀 Preparing job..." } });

        const onProgress: RenderProgressCallback = (message, progress) => {
            const progressPercent = progress ? ` (${Math.round(progress * 100)}%)` : '';
            dispatch({ type: 'SET_STATUS', payload: `${message}${progressPercent}` });
        };

        try {
            const result = isSmokeTest ? await runSmokeTest(onProgress) : await generateVideo(options, driveAssets, onProgress);
            
            if (result && 'videoUrl' in result && result.videoUrl) {
                // This path handles smoke tests and quick previews which return a direct video URL.
                dispatch({
                    type: 'SET_VIDEO_RESULT',
                    payload: {
                        videoUrl: result.videoUrl,
                        qaReport: result.qaReport,
                        script: result.generationResult?.script || "✅ Render complete! Play the video above.",
                        storyboard: result.generationResult?.storyboard || []
                    }
                });
            } else if (result && 'id' in result) { // It's a VideoJob
                 const newJob = result as VideoJob;
                 dispatch({ type: 'ADD_JOB', payload: newJob });
                 dispatch({ type: 'UPDATE_JOB_STATUS', payload: { jobId: newJob.id, status: 'Rendering' } });
                 dispatch({ type: 'SET_STATUS', payload: `✅ Job "${newJob.id}" created! The backend will process it shortly.` });

            } else if (result && 'generationResult' in result) { // Dry Run or other non-video result
                dispatch({
                    type: 'SET_VIDEO_RESULT',
                    payload: {
                        videoUrl: null,
                        qaReport: null,
                        script: result.generationResult?.script || "✅ Operation complete.",
                        storyboard: result.generationResult?.storyboard || []
                    }
                });
            }

        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
            dispatch({ type: 'SET_STATUS', payload: `❌ Error: ${errorMessage}` });
            console.error(error);
        } finally {
            dispatch({ type: 'SET_LOADING', payload: { loading: false } });
        }
    }, [options, driveAssets]);

    // --- AI Co-Pilot Handlers ---
    const handleGenerateScript = async () => {
        setIsGeneratingScript(true);
        dispatch({ type: 'SET_STATUS', payload: '✍️ Generating script...' });
        try {
            const script = await generateScriptFromTopic(scriptTopic);
            handleOptionChange('ttsText', script);
            handleOptionChange('useTts', true);
            dispatch({ type: 'SET_STATUS', payload: '✅ Script generated successfully!' });
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            dispatch({ type: 'SET_STATUS', payload: `❌ Error generating script: ${errorMessage}` });
        } finally {
            setIsGeneratingScript(false);
        }
    };

    const handleGenerateBackground = async () => {
        setIsGeneratingBg(true);
        dispatch({ type: 'SET_STATUS', payload: '🖼️ Generating background image...' });
        dispatch({ type: 'SET_BG_PREVIEW', payload: null });
        try {
            const imageUrl = await generateBackgroundImage(bgPrompt);
            dispatch({ type: 'SET_BG_PREVIEW', payload: imageUrl });
            handleOptionChange('bgFilename', 'AI Generated');
            handleOptionChange('generatedBgUrl', imageUrl);
            dispatch({ type: 'SET_STATUS', payload: '✅ Background generated successfully!' });
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            dispatch({ type: 'SET_STATUS', payload: `❌ Error generating background: ${errorMessage}` });
        } finally {
            setIsGeneratingBg(false);
        }
    };
    
    const handleAnalyzeScript = async () => {
        setIsAnalyzingScript(true);
        dispatch({ type: 'SET_STATUS', payload: '🤖 Analyzing script for suggestions...' });
        setAiSuggestions([]);
        try {
            const suggestions = await analyzeScriptForSuggestions(options.ttsText, FREE_STICKER_LIBRARY);
            setAiSuggestions(suggestions);
            dispatch({ type: 'SET_STATUS', payload: `✅ Analysis complete. Found ${suggestions.length} suggestions.` });
        } catch (error) {
             const errorMessage = error instanceof Error ? error.message : 'Unknown error';
             dispatch({ type: 'SET_STATUS', payload: `❌ Error analyzing script: ${errorMessage}` });
        } finally {
            setIsAnalyzingScript(false);
        }
    };

    const handleHarmonizeColors = async () => {
        setIsHarmonizing(true);
        dispatch({ type: 'SET_STATUS', payload: '🎨 Harmonizing colors with AI...' });
        try {
            const scriptContext = options.ttsText.substring(0, 250);
            const backgroundContext = options.bgFilename === 'AI Generated' 
                ? `The user wants a background described as: "${bgPrompt}"`
                : `Using a pre-made background image named '${options.bgFilename}'`;
            const palette = await harmonizeColors(scriptContext, backgroundContext);
            dispatch({ type: 'UPDATE_OPTION', payload: { key: 'activeColor', value: palette.activeColor } });
            dispatch({ type: 'UPDATE_OPTION', payload: { key: 'keywordColor', value: palette.keywordColor } });
            dispatch({ type: 'UPDATE_OPTION', payload: { key: 'outlineColor', value: palette.outlineColor } });
            dispatch({ type: 'SET_STATUS', payload: '✅ Colors harmonized successfully!' });
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown AI error';
            dispatch({ type: 'SET_STATUS', payload: `❌ Could not harmonize colors: ${errorMessage}` });
        } finally {
            setIsHarmonizing(false);
        }
    };

    const handleGenerateVocab = async () => {
        setIsGeneratingVocab(true);
        dispatch({ type: 'SET_STATUS', payload: '📚 Generating vocabulary list...' });
        try {
            const vocabList = await generateVocabularyList(vocabTopic);
            setDynamicVocabulary(vocabList);
            dispatch({ type: 'SET_STATUS', payload: `✅ Successfully generated a new vocabulary list with ${vocabList.length} words!` });
        } catch (error) {
             const errorMessage = error instanceof Error ? error.message : 'Unknown error';
             dispatch({ type: 'SET_STATUS', payload: `❌ Error generating vocabulary: ${errorMessage}` });
        } finally {
            setIsGeneratingVocab(false);
        }
    };

    const handleGenerateChapters = async () => {
        setIsGeneratingChapters(true);
        dispatch({ type: 'SET_STATUS', payload: '📖 Generating chapters...' });
        setChapters([]);
        try {
            const chapterList = await generateChapters(options.ttsText);
            setChapters(chapterList);
            dispatch({ type: 'SET_STATUS', payload: `✅ Generated ${chapterList.length} chapters.` });
        } catch (error) {
             const errorMessage = error instanceof Error ? error.message : 'Unknown error';
             dispatch({ type: 'SET_STATUS', payload: `❌ Error generating chapters: ${errorMessage}` });
        } finally {
            setIsGeneratingChapters(false);
        }
    };

    const handleGenerateMetadata = async () => {
        setIsGeneratingMetadata(true);
        dispatch({ type: 'SET_STATUS', payload: '📝 Generating SEO metadata...' });
        setMetadata(null);
        try {
            const result = await generateMetadata(options.ttsText);
            setMetadata(result);
            dispatch({ type: 'SET_STATUS', payload: '✅ SEO metadata generated.' });
        } catch (error) {
             const errorMessage = error instanceof Error ? error.message : 'Unknown error';
             dispatch({ type: 'SET_STATUS', payload: `❌ Error generating metadata: ${errorMessage}` });
        } finally {
            setIsGeneratingMetadata(false);
        }
    };
    
    const handleQuickModeGenerate = async () => {
        setIsQuickModeRunning(true);
        setQuickModeStatus([]);
        dispatch({ type: 'SET_VIDEO_RESULT', payload: { videoUrl: null, qaReport: null, storyboard: [], script: "🚀 Starting Quick Mode..." } });
        
        const statusUpdates: string[] = [];
        const addStatus = (msg: string) => {
            statusUpdates.push(msg);
            setQuickModeStatus([...statusUpdates]);
        };

        addStatus("▶️ Starting Quick Mode...");

        try {
            addStatus("1/4: 🎨 Designing video style with AI...");
            const availableMusic = driveAssets?.music.map(f => f.name) ?? [];
            const availableImages = driveAssets?.images.map(f => f.name) ?? [];
            const style = await generateStyleFromTopic(quickModeTopic, availableMusic, availableImages);
            
            addStatus("2/4: ✍️ Writing script...");
            const script = await generateScriptFromTopic(quickModeTopic);

            addStatus("3/4: 🖼️ Generating background...");
            const bgPrompt = `cinematic, high quality photo, ${quickModeTopic}`;
            const imageUrl = await generateBackgroundImage(bgPrompt);
            
            addStatus("4/4: ⚙️ Assembling video...");
            const finalOptions: VideoOptions = { 
                ...DEFAULT_VIDEO_OPTIONS, 
                ...style,
                ttsText: script, 
                useTts: true, 
                aspect: quickModeAspect, 
                bgFilename: 'AI Generated', 
                generatedBgUrl: imageUrl,
            };
            setLastQuickGenOptions(finalOptions);
            dispatch({ type: 'SET_BG_PREVIEW', payload: imageUrl });
            
            const onProgress: RenderProgressCallback = (message, progress) => {
                const progressPercent = progress ? ` (${Math.round(progress * 100)}%)` : '';
                addStatus(`🚀 Rendering preview... ${message}${progressPercent}`);
            };
            
            // @ts-ignore - quickPreview is a transient property
            const videoUrl = await generateQuickPreview({ ...finalOptions, quickPreview: true }, onProgress);

            dispatch({
                type: 'SET_VIDEO_RESULT',
                payload: {
                    videoUrl,
                    qaReport: null, // No QA report for quick preview
                    script: script,
                    storyboard: [{ scene: 1, visuals: 'AI Generated', dialogue: script }],
                }
            });
            addStatus("✅ Preview ready!");

        } catch (error) {
            addStatus(`❌ Error in Quick Mode: ${error instanceof Error ? error.message : 'Unknown error'}`);
        } finally {
            setIsQuickModeRunning(false);
        }
    };

    const handleSwitchToPro = () => {
        if (lastQuickGenOptions) {
            dispatch({ type: 'SET_OPTIONS', payload: lastQuickGenOptions });
            if (lastQuickGenOptions.generatedBgUrl) {
                dispatch({ type: 'SET_BG_PREVIEW', payload: lastQuickGenOptions.generatedBgUrl });
            }
        }
        setAppMode('Pro');
        setActiveStep(1); // Reset to first step in pro mode
    };

    const rerunJob = async (jobId: string) => {
         dispatch({ type: 'SET_STATUS', payload: `🔄 Re-running job ${jobId}...` });
         dispatch({ type: 'UPDATE_JOB_STATUS', payload: { jobId: jobId, status: 'Rendering' } });
        // The backend will pick up the job on the next poll cycle automatically.
        // No need to trigger anything. Just update the status.
    };

    const DriveAuthWall = () => (
        <div className="flex flex-col items-center justify-center min-h-screen w-full bg-gray-800 text-center p-4 py-8 overflow-y-auto">
            <h2 className="text-2xl font-bold text-green-400 mb-2">Connect to Google Drive</h2>
            <p className="text-gray-400 mb-6 max-w-md">To get started, sign in to your Google Account. This may open a popup window.</p>
    
            <button
                onClick={handleSignIn}
                disabled={!isAppReady || isSigningIn}
                className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-800/50 disabled:cursor-not-allowed text-white font-bold py-3 px-6 rounded-lg transition-colors text-lg inline-flex items-center gap-2"
            >
                {isSigningIn ? (
                    <>
                        <svg className="animate-spin h-6 w-6" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        <span>Waiting for Sign-In...</span>
                    </>
                ) : (
                    <>
                        <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M21.35 11.1H12.18V13.83H18.69C18.36 17.64 15.19 19.27 12.19 19.27C8.36 19.27 5.03 16.25 5.03 12.55C5.03 8.85 8.36 5.83 12.19 5.83C14.29 5.83 15.93 6.57 17.24 7.74L19.23 5.96C17.26 4.19 14.84 3 12.19 3C7.03 3 3 7.5 3 12.55C3 17.6 7.03 22.1 12.19 22.1C17.6 22.1 21.55 18.27 21.55 12.81C21.55 12.08 21.48 11.58 21.35 11.1Z"/></svg>
                        Sign In with Google
                    </>
                )}
            </button>
    
            {initializationError && (
                <div className="w-full max-w-3xl">
                    <div className="bg-red-900/50 border border-red-700 p-4 rounded-lg max-w-2xl mx-auto mt-6 text-left">
                        <h3 className="font-bold text-red-300">Connection Error</h3>
                        <p className="text-sm text-red-200 whitespace-pre-wrap">{initializationError}</p>
                    </div>
                    <BackendSetupInstructions />
                </div>
            )}
    
            <div className="fixed bottom-4 text-xs text-gray-600">{statusMessage}</div>
        </div>
    );
    
    const assetNames = {
        audio: driveAssets?.audio.map(f => f.name) ?? [],
        images: driveAssets?.images.map(f => f.name) ?? [],
        videos: driveAssets?.videos.map(f => f.name) ?? [],
        fonts: driveAssets?.fonts.map(f => f.name) ?? [],
        music: driveAssets?.music.map(f => f.name) ?? [],
        figures: driveAssets?.figures.map(f => f.name) ?? [],
    };
    
    const bgOptions = useMemo(() => {
        const base = ['None'];
        if (generatedBgPreview) base.push('AI Generated');
        return [...base, ...assetNames.images];
    }, [generatedBgPreview, assetNames.images]);

    const ProModeUI = () => (
        <div className="flex h-screen w-full">
            {/* Left Panel: Configuration */}
            <div className="w-1/3 h-screen flex flex-col p-6 bg-gray-800/50 border-r border-gray-700/50">
                <header className="mb-6 flex-shrink-0 flex justify-between items-center">
                    <div>
                        <h1 className="text-2xl font-bold text-green-400">God Mode Video Robot</h1>
                        <p className="text-sm text-gray-400">v33.1 Production Line</p>
                    </div>
                     {isFetchingAssets ? (
                        <div className="flex items-center gap-2 text-sm text-gray-400">
                            <svg className="animate-spin h-5 w-5 text-green-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            <span>Scanning Drive...</span>
                        </div>
                    ) : (
                        <button onClick={handleSignOut} className="text-xs bg-gray-600 hover:bg-gray-700 text-gray-200 py-1 px-3 rounded-full">Sign Out</button>
                    )}
                </header>
                
                {/* Pipeline Steps Navigator */}
                <div className="flex-shrink-0 mb-4 border-b border-gray-700">
                    <nav className="flex -mb-px">
                        {PIPELINE_STEPS.map((step, index) => (
                            <button
                                key={step}
                                onClick={() => setActiveStep(index + 1)}
                                className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors duration-200 ${
                                    activeStep === index + 1
                                        ? 'border-green-400 text-green-400'
                                        : 'border-transparent text-gray-400 hover:text-gray-200 hover:border-gray-500'
                                }`}
                            >
                                {step}
                            </button>
                        ))}
                    </nav>
                </div>

                <div className="flex-grow overflow-y-auto custom-scrollbar pr-2 -mr-2">
                    {activeStep === 1 && (
                        <div>
                             <Accordion title="🎛️ General & Presets" isOpenDefault>
                                <div className="space-y-4">
                                    <div>
                                        <label className="block text-sm font-medium text-gray-400 mb-2">Load Preset</label>
                                        <select value={activePreset} onChange={handleLoadPreset} className="w-full bg-gray-700 border border-gray-600 rounded-md p-2 text-gray-200 focus:ring-2 focus:ring-green-500">
                                            <option value="Default">Default Settings</option>
                                            {Object.keys(userPresets).map(name => <option key={name} value={name}>{name}</option>)}
                                        </select>
                                        {activePreset !== 'Default' && (
                                            <button onClick={handleDeletePreset} className="text-xs text-red-400 hover:text-red-500 mt-2">Delete Preset</button>
                                        )}
                                    </div>
                                    <div className="flex gap-2">
                                        <Input
                                            label="Save Current as Preset"
                                            name="newPresetName"
                                            value={newPresetName}
                                            onChange={(e) => setNewPresetName(e.target.value)}
                                            placeholder="My Awesome Preset"
                                        />
                                        <button onClick={handleSavePreset} className="self-end bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-md transition-colors h-10">Save</button>
                                    </div>
                                    <Checkbox label="Dry Run (generate job data only)" name="dryRun" checked={options.dryRun} onChange={handleChange} />
                                </div>
                            </Accordion>

                            <Accordion title="🎬 Core Media">
                                <SearchableDropdown
                                    label="Audio Source"
                                    name="audioFilename"
                                    value={options.audioFilename}
                                    onChange={handleSearchableDropdownChange}
                                    options={['None', ...assetNames.audio]}
                                    placeholder="Select Audio"
                                />
                                <SearchableDropdown
                                    label="Background Image"
                                    name="bgFilename"
                                    value={options.bgFilename}
                                    onChange={handleSearchableDropdownChange}
                                    options={bgOptions}
                                    placeholder="Select Background"
                                />
                            </Accordion>

                            <Accordion title="✍️ Script & TTS">
                                <Checkbox label="Use Text-to-Speech (TTS)" name="useTts" checked={options.useTts} onChange={handleChange} />
                                {options.useTts && (
                                    <>
                                    <TextArea
                                            label="TTS Text"
                                            name="ttsText"
                                            value={options.ttsText}
                                            onChange={handleChange}
                                            placeholder="Enter the text you want to convert to speech here."
                                        />
                                        <div className="mt-2 p-3 bg-gray-900/50 rounded-lg">
                                            <p className="text-sm font-semibold mb-2 text-green-400">AI Scriptwriter</p>
                                            <Input
                                                label="Generate script from a topic"
                                                name="scriptTopic"
                                                value={scriptTopic}
                                                onChange={(e) => setScriptTopic(e.target.value)}
                                                placeholder="e.g., The importance of hydration"
                                            />
                                            <button onClick={handleGenerateScript} disabled={!scriptTopic || isGeneratingScript} className="w-full mt-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-800/50 text-white text-sm font-bold py-2 px-4 rounded-md transition-colors">
                                                {isGeneratingScript ? 'Generating...' : 'Generate Script'}
                                            </button>
                                        </div>
                                    </>
                                )}
                            </Accordion>
                        </div>
                    )}
                    {activeStep === 2 && (
                        <div>
                             <Accordion title="🎨 Caption Style" isOpenDefault>
                                <RadioGroup
                                    label="Style Preset"
                                    name="captionStylePreset"
                                    value={options.captionStylePreset}
                                    options={Object.keys(CAPTION_STYLE_PRESETS)}
                                    onChange={handlePresetChange}
                                />
                                <hr className="my-4 border-gray-600" />
                                
                                <div className="grid grid-cols-2 gap-4">
                                    <SearchableDropdown
                                        label="Font"
                                        name="fontChoice"
                                        value={options.fontChoice}
                                        onChange={handleSearchableDropdownChange}
                                        options={['Roboto', 'Inter', 'Merienda', ...assetNames.fonts]}
                                        placeholder="Select Font"
                                    />
                                    <Slider
                                        label="Font Size (px)"
                                        name="fontSize"
                                        value={options.fontSize}
                                        min={30}
                                        max={150}
                                        step={1}
                                        onChange={debouncedHandleChange}
                                    />
                                </div>
                                
                                <div className="grid grid-cols-2 gap-x-4 mt-4">
                                    <Checkbox
                                        label="Bold"
                                        name="fontBold"
                                        checked={options.fontBold}
                                        onChange={handleChange}
                                    />
                                    <Checkbox
                                        label="Italic"
                                        name="fontItalic"
                                        checked={options.fontItalic}
                                        onChange={handleChange}
                                    />
                                </div>

                                <div className="grid grid-cols-2 gap-4 mt-4">
                                    <ColorPicker
                                        label="Active Word Color"
                                        name="activeColor"
                                        value={options.activeColor}
                                        onChange={handleChange}
                                    />
                                    <ColorPicker
                                        label="Keyword Color"
                                        name="keywordColor"
                                        value={options.keywordColor}
                                        onChange={handleChange}
                                    />
                                </div>
                                <button onClick={handleHarmonizeColors} disabled={isHarmonizing} className="w-full mt-2 bg-teal-600 hover:bg-teal-700 disabled:bg-teal-800/50 text-white text-xs font-bold py-1 px-3 rounded-md transition-colors">
                                    {isHarmonizing ? 'Harmonizing...' : '🎨 Harmonize Colors with AI'}
                                </button>

                                <hr className="my-4 border-gray-600" />
                                <p className="font-semibold text-gray-300 mb-2">Border & Shadow</p>
                                <div className="grid grid-cols-2 gap-4">
                                    <Slider
                                        label="Border Thickness (px)"
                                        name="borderThickness"
                                        value={options.borderThickness}
                                        min={0}
                                        max={15}
                                        step={0.5}
                                        onChange={debouncedHandleChange}
                                    />
                                    <ColorPicker
                                        label="Border Color"
                                        name="outlineColor"
                                        value={options.outlineColor}
                                        onChange={handleChange}
                                    />
                                    <Slider
                                        label="Shadow Distance (px)"
                                        name="shadowDistance"
                                        value={options.shadowDistance}
                                        min={0}
                                        max={20}
                                        step={1}
                                        onChange={debouncedHandleChange}
                                    />
                                    <Slider
                                        label="Shadow Opacity"
                                        name="shadowOpacity"
                                        value={options.shadowOpacity}
                                        min={0}
                                        max={1}
                                        step={0.05}
                                        onChange={debouncedHandleChange}
                                    />
                                </div>
                                
                                <hr className="my-4 border-gray-600" />
                                <p className="font-semibold text-gray-300 mb-2">Background Box</p>
                                <RadioGroup label="Style" name="captionBgStyle" value={options.captionBgStyle} options={['None', 'Full']} onChange={handleChange} />
                                {options.captionBgStyle !== 'None' && (
                                    <div className="grid grid-cols-2 gap-4 mt-2">
                                        <ColorPicker label="Color" name="captionBgColor" value={options.captionBgColor} onChange={handleChange} />
                                        <Slider label="Opacity" name="captionBgOpacity" value={options.captionBgOpacity} min={0} max={1} step={0.05} onChange={debouncedHandleChange} />
                                    </div>
                                )}
                            </Accordion>

                             <Accordion title="📐 Layout & Pacing">
                                <RadioGroup label="Aspect Ratio" name="aspect" value={options.aspect} options={['9:16', '1:1', '16:9']} onChange={handleChange} />
                                <RadioGroup label="Caption Position" name="captionPos" value={options.captionPos} options={['Top', 'Middle', 'Bottom']} onChange={handleChange} />
                                <Slider
                                    label="Vertical Margin (px)"
                                    name="captionMarginV"
                                    value={options.captionMarginV}
                                    min={0}
                                    max={400}
                                    step={5}
                                    onChange={debouncedHandleChange}
                                />
                                <div className="grid grid-cols-2 gap-4">
                                    <Slider
                                        label="Max words per line"
                                        name="maxWordsPerLine"
                                        value={options.maxWordsPerLine}
                                        min={1}
                                        max={10}
                                        step={1}
                                        onChange={debouncedHandleChange}
                                    />
                                    <Slider
                                        label="Max words per caption"
                                        name="maxWordsPerCap"
                                        value={options.maxWordsPerCap}
                                        min={1}
                                        max={20}
                                        step={1}
                                        onChange={debouncedHandleChange}
                                    />
                                </div>
                            </Accordion>
                            
                            <Accordion title="✨ Visual Enhancements">
                                <Checkbox label="Ken Burns Effect (slow zoom)" name="useKenburns" checked={options.useKenburns} onChange={handleChange} />
                                
                                <div className="p-3 bg-gray-900/50 rounded-lg my-4">
                                    <RadioGroup
                                        label="Supplemental Visuals (Figures & B-Roll)"
                                        name="figuresMode"
                                        value={options.figuresMode}
                                        options={['Off', 'AI', 'Manual']}
                                        onChange={handleChange}
                                    />

                                    {options.figuresMode === 'AI' && (
                                        <div className="mt-3 space-y-4 pl-2 border-l-2 border-green-500/50">
                                            <p className="text-xs text-gray-400">The AI will generate and insert relevant images/clips based on the script.</p>
                                            <Dropdown label="Visual Style" name="style" value={options.aiFiguresConfig.style} options={['Photorealistic', 'Animated', 'Abstract', 'Cinematic']} onChange={(e) => handleAIFigureConfigChange('style', e.target.value as SemanticFigureStyle)} />
                                            <Dropdown label="Density" name="density" value={options.aiFiguresConfig.density} options={['Low', 'Medium', 'High']} onChange={(e) => handleAIFigureConfigChange('density', e.target.value as SemanticFigureDensity)} />
                                            <Dropdown label="Interpretation" name="interpretation" value={options.aiFiguresConfig.interpretation} options={['Literal', 'Metaphorical']} onChange={(e) => handleAIFigureConfigChange('interpretation', e.target.value as SemanticFigureInterpretation)} />
                                            <Input label="Artistic / Creative Brief" name="creativeBrief" value={options.aiFiguresConfig.creativeBrief} onChange={debouncedAIFigureBriefChange} placeholder="e.g., '80s, neon, vibrant'"/>
                                        </div>
                                    )}

                                    {options.figuresMode === 'Manual' && (
                                         <div className="mt-3 space-y-4 pl-2 border-l-2 border-blue-500/50">
                                            <p className="text-xs text-gray-400">Select video assets to use as B-Roll clips. They will be inserted automatically based on the timing below.</p>
                                            <div>
                                                <Input label="Search B-Roll Videos" name="manualFiguresSearch" value={manualFiguresSearch} onChange={(e) => setManualFiguresSearch(e.target.value)} placeholder="Filter by name..."/>
                                                <div className="space-y-1 max-h-32 overflow-y-auto bg-gray-800 p-2 rounded-md mt-2">
                                                    {assetNames.figures
                                                        .filter(video => video.toLowerCase().includes(manualFiguresSearch.toLowerCase()))
                                                        .map(video => (
                                                        <Checkbox 
                                                            key={video}
                                                            label={video}
                                                            name={video}
                                                            checked={options.manualFiguresConfig.selectedVideos.includes(video)}
                                                            onChange={() => handleManualVideoToggle(video)}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-3 gap-2">
                                                <Slider label="First at (s)" name="firstAt" value={options.manualFiguresConfig.firstAt} min={0} max={300} step={1} onChange={(e) => handleManualFigureConfigChange('firstAt', parseFloat(e.target.value))} />
                                                <Slider label="Every (s)" name="every" value={options.manualFiguresConfig.every} min={5} max={300} step={1} onChange={(e) => handleManualFigureConfigChange('every', parseFloat(e.target.value))} />
                                                <Slider label="Length (s)" name="length" value={options.manualFiguresConfig.length} min={1} max={10} step={0.5} onChange={(e) => handleManualFigureConfigChange('length', parseFloat(e.target.value))} />
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="p-3 bg-gray-900/50 rounded-lg">
                                    <Checkbox label="Use Stickers" name="useStickers" checked={options.useStickers} onChange={handleChange} />
                                    {options.useStickers && (
                                        <div className="mt-3 space-y-3">
                                            <Input label="Search stickers" name="stickerSearch" value={stickerSearch} onChange={(e) => setStickerSearch(e.target.value)} placeholder="e.g., 'fire', 'success'"/>
                                            <div className="max-h-40 overflow-y-auto grid grid-cols-5 gap-2 p-2 bg-gray-800 rounded-md">
                                                {filteredStickers.map(sticker => (
                                                    <button key={sticker.id} onClick={() => handleStickerToggle(sticker.id)} className={`text-3xl rounded-md p-1 transition-all duration-200 ${options.selectedStickers.includes(sticker.id) ? 'bg-green-500 scale-110' : 'bg-gray-700 hover:bg-gray-600'}`}>
                                                        {sticker.emoji}
                                                    </button>
                                                ))}
                                            </div>
                                            <Slider label="Sticker Duration (s)" name="stickerDurationS" value={options.stickerDurationS} min={0.5} max={5} step={0.1} onChange={debouncedHandleChange} />
                                        </div>
                                    )}
                                </div>
                            </Accordion>
                            
                            <Accordion title="🎵 Audio & Music">
                                <SearchableDropdown label="Background Music (BGM)" name="bgmName" value={options.bgmName} onChange={handleSearchableDropdownChange} options={['None', ...assetNames.music]} placeholder="Select Music"/>
                                <Slider label="BGM Volume (dB)" name="bgmDb" value={options.bgmDb} min={-40} max={0} step={1} onChange={debouncedHandleChange} />
                                <Checkbox label="Duck BGM for speech" name="bgmDuck" checked={options.bgmDuck} onChange={handleChange} />
                            </Accordion>
                            
                            <Accordion title="🎞️ Video Composition">
                                <div className="grid grid-cols-2 gap-4">
                                    <SearchableDropdown label="Intro Video" name="introMp4Name" value={options.introMp4Name} onChange={handleSearchableDropdownChange} options={['None', ...assetNames.videos]} placeholder="Select Intro" />
                                    <div className="flex items-center pt-5">
                                      <Checkbox label="Use Chroma Key" name="introUseKey" checked={options.introUseKey} onChange={handleChange} />
                                    </div>
                                    <SearchableDropdown label="Outro Video" name="outroMp4Name" value={options.outroMp4Name} onChange={handleSearchableDropdownChange} options={['None', ...assetNames.videos]} placeholder="Select Outro" />
                                     <div className="flex items-center pt-5">
                                      <Checkbox label="Use Chroma Key" name="outroUseKey" checked={options.outroUseKey} onChange={handleChange} />
                                    </div>
                                </div>
                                <hr className="my-4 border-gray-600" />
                                <p className="font-semibold text-gray-300 mb-2">Call-to-Action (CTA) Loop</p>
                                <SearchableDropdown label="CTA Video" name="ctaLoopMp4Name" value={options.ctaLoopMp4Name} onChange={handleSearchableDropdownChange} options={['None', ...assetNames.videos]} placeholder="Select CTA"/>
                                <div className="grid grid-cols-2 gap-4 mt-2">
                                  <Slider label="Start At (s)" name="ctaStartS" value={options.ctaStartS} min={0} max={300} step={1} onChange={debouncedHandleChange} />
                                  <Slider label="Repeat Every (s)" name="ctaRepeatS" value={options.ctaRepeatS} min={0} max={300} step={1} onChange={debouncedHandleChange} />
                                </div>
                                <RadioGroup label="Position" name="ctaPos" value={options.ctaPos} options={['Top', 'Middle', 'Bottom']} onChange={handleChange} />
                                <p className="text-xs text-gray-400 mt-2">Chroma Key Settings:</p>
                                <div className="grid grid-cols-2 gap-4 mt-1">
                                    <ColorPicker label="Key Color" name="ctaKeyColor" value={options.ctaKeyColor} onChange={handleChange} />
                                    <Slider label="Similarity" name="ctaSimilarity" value={options.ctaSimilarity} min={0.01} max={1.0} step={0.01} onChange={debouncedHandleChange} />
                                    <Slider label="Blend" name="ctaBlend" value={options.ctaBlend} min={0.0} max={1.0} step={0.01} onChange={debouncedHandleChange} />
                                </div>
                            </Accordion>
                            
                            <Accordion title="✂️ Advanced Processing">
                                 <Dropdown label="Transcription Model" name="whisperSize" value={options.whisperSize} onChange={handleChange} options={['large-v3', 'medium', 'small']} />
                                <hr className="my-4 border-gray-600" />
                                <p className="font-semibold text-gray-300 mb-2">Shorts Mode</p>
                                <RadioGroup label="Mode" name="shortsMode" value={options.shortsMode} options={['Off', 'Auto', 'Force']} onChange={handleChange} />
                                 {options.shortsMode !== 'Off' && <div className="grid grid-cols-2 gap-4 mt-2">
                                    <Slider label="Min Length (s)" name="shortsMinS" value={options.shortsMinS} min={15} max={300} step={1} onChange={debouncedHandleChange} />
                                    <Slider label="Max Length (s)" name="shortsMaxS" value={options.shortsMaxS} min={30} max={600} step={1} onChange={debouncedHandleChange} />
                                </div>}
                            </Accordion>

                            <Accordion title="📚 Vocabulary & Education">
                                <div className="space-y-4">
                                    {(Object.keys(options.vocabHighlights) as VocabLevel[]).map(level => (
                                        <div key={level} className="flex items-center justify-between p-2 bg-gray-900/50 rounded-lg">
                                            <Checkbox 
                                                label={`Highlight Level ${level} Words`} 
                                                name={`vocab_${level}`} 
                                                checked={options.vocabHighlights[level].enabled} 
                                                onChange={(e) => handleVocabChange(level, 'enabled', e.target.checked)}
                                            />
                                            {options.vocabHighlights[level].enabled && (
                                                <input 
                                                    type="color"
                                                    value={options.vocabHighlights[level].color}
                                                    onChange={(e) => handleVocabChange(level, 'color', e.target.value)}
                                                    className="w-8 h-8 p-0 border-none rounded-md bg-gray-700 cursor-pointer"
                                                />
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </Accordion>
                        </div>
                    )}
                    {activeStep === 3 && (
                        <div>
                             <Accordion title="🤖 AI Assistant Tools" isOpenDefault>
                                <div className="space-y-4">
                                    <div className="p-3 bg-gray-900/50 rounded-lg">
                                        <p className="text-sm font-semibold mb-2 text-green-400">AI Background Generator</p>
                                        <Input
                                            label="Describe the background you want"
                                            name="bgPrompt"
                                            value={bgPrompt}
                                            onChange={(e) => setBgPrompt(e.target.value)}
                                            placeholder="e.g., 'Futuristic cityscape at night, neon glow'"
                                        />
                                        <button onClick={handleGenerateBackground} disabled={!bgPrompt || isGeneratingBg} className="w-full mt-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-800/50 text-white text-sm font-bold py-2 px-4 rounded-md transition-colors">
                                            {isGeneratingBg ? 'Generating...' : 'Generate Background'}
                                        </button>
                                    </div>
                                    <div className="p-3 bg-gray-900/50 rounded-lg">
                                        <p className="text-sm font-semibold mb-2 text-green-400">Smart Suggestion Engine</p>
                                        <button onClick={handleAnalyzeScript} disabled={isAnalyzingScript || !options.ttsText} className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-800/50 text-white text-sm font-bold py-2 px-4 rounded-md transition-colors">
                                            {isAnalyzingScript ? 'Analyzing...' : 'Analyze script for suggestions'}
                                        </button>
                                        {aiSuggestions.length > 0 && (
                                            <div className="mt-3 space-y-2 text-sm">
                                                {aiSuggestions.map((s, i) => (
                                                    <div key={i} className="p-2 bg-gray-800 rounded-md">
                                                        <p className="text-gray-300"><span className="font-semibold text-green-400">{s.time_marker}:</span> {s.suggestion_text}</p>
                                                        {s.action?.type === 'add_sticker' && (
                                                            <button onClick={() => handleStickerToggle(s.action.stickerId)} className="text-xs bg-green-600 hover:bg-green-700 text-white font-bold py-1 px-2 rounded-md mt-1">
                                                                Apply Sticker {FREE_STICKER_LIBRARY.find(st => st.id === s.action?.stickerId)?.emoji}
                                                            </button>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                    <div className="p-3 bg-gray-900/50 rounded-lg">
                                        <p className="text-sm font-semibold mb-2 text-green-400">AI Vocabulary Generator</p>
                                         <p className="text-xs text-gray-400 mb-2">Generate a new set of vocabulary words to highlight based on a topic.</p>
                                        <Input
                                            label="Topic"
                                            name="vocabTopic"
                                            value={vocabTopic}
                                            onChange={(e) => setVocabTopic(e.target.value)}
                                            placeholder="e.g., 'Space Exploration'"
                                        />
                                        <button onClick={handleGenerateVocab} disabled={!vocabTopic || isGeneratingVocab} className="w-full mt-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-800/50 text-white text-sm font-bold py-2 px-4 rounded-md transition-colors">
                                            {isGeneratingVocab ? 'Generating...' : 'Generate Vocabulary List'}
                                        </button>
                                    </div>
                                    <div className="p-3 bg-gray-900/50 rounded-lg">
                                        <p className="text-sm font-semibold mb-2 text-green-400">YouTube Content Pack</p>
                                        <p className="text-xs text-gray-400 mb-2">Generate SEO-optimized title, description, tags, and chapters for your video.</p>
                                        <div className="grid grid-cols-2 gap-2">
                                            <button onClick={handleGenerateChapters} disabled={isGeneratingChapters || !options.ttsText} className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-800/50 text-white text-xs font-bold py-2 px-2 rounded-md transition-colors">
                                                {isGeneratingChapters ? '...' : 'Chapters'}
                                            </button>
                                            <button onClick={handleGenerateMetadata} disabled={isGeneratingMetadata || !options.ttsText} className="w-full mt-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-800/50 text-white text-sm font-bold py-2 px-4 rounded-md transition-colors">
                                                {isGeneratingMetadata ? '...' : 'Metadata (SEO)'}
                                            </button>
                                        </div>
                                        {chapters.length > 0 && (
                                            <div className="mt-2 text-xs bg-gray-800 p-2 rounded-md">
                                                <h4 className="font-bold mb-1 text-gray-300">Generated Chapters:</h4>
                                                <ul className="list-disc list-inside space-y-1">
                                                    {chapters.map((c, i) => <li key={i}><strong className="text-green-400">{c.title}:</strong> {c.description}</li>)}
                                                </ul>
                                            </div>
                                        )}
                                        {metadata && (
                                            <div className="mt-2 text-xs bg-gray-800 p-2 rounded-md space-y-2">
                                                <div><h4 className="font-bold text-gray-300">Title:</h4><p className="text-green-400">{metadata.title}</p></div>
                                                <div><h4 className="font-bold text-gray-300">Description:</h4><p>{metadata.description}</p></div>
                                                <div><h4 className="font-bold text-gray-300">Tags:</h4><p className="text-gray-400">{metadata.tags.join(', ')}</p></div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </Accordion>
                        </div>
                    )}
                </div>
            </div>

            {/* Right Panel: Preview & Output */}
            <div className="w-2/3 h-screen flex flex-col p-6">
                 <div className="flex-grow flex items-center justify-center bg-black rounded-lg overflow-hidden relative" ref={previewContainerRef}>
                    {videoUrl ? (
                        <video key={videoUrl} controls autoPlay className="max-w-full max-h-full">
                            <source src={videoUrl} type="video/mp4" />
                            Your browser does not support the video tag.
                        </video>
                    ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center">
                             <div className="text-center text-gray-500">
                                <svg className="mx-auto h-12 w-12" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.55a1 1 0 011.45.89V18.11a1 1 0 01-1.45.89L15 15M4 6h10a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2z" /></svg>
                                <p className="mt-2 font-semibold">Live Preview</p>
                                <p className="text-sm">Change settings and see the result here before rendering.</p>
                            </div>
                             <div 
                                className="absolute"
                                style={{
                                    width: `${1080 * previewScale}px`,
                                    height: `${1920 * previewScale}px`,
                                    pointerEvents: 'none',
                                    transform: `scale(${previewScale})`,
                                    transformOrigin: 'center center',
                                }}
                            >
                                <img
                                    src={generatedBgPreview || `https://placehold.co/${options.aspect.replace(':', 'x')}/1f2937/4b5563.png?text=${encodeURIComponent(options.bgFilename)}`}
                                    className={`absolute inset-0 w-full h-full object-cover ${options.useKenburns ? 'ken-burns' : ''}`}
                                    alt="Background Preview"
                                />
                                <div
                                    className="absolute w-full flex items-center justify-center"
                                    style={{
                                        top: options.captionPos === 'Top' ? `${options.captionMarginV}px` : (options.captionPos === 'Middle' ? '50%' : undefined),
                                        bottom: options.captionPos === 'Bottom' ? `${options.captionMarginV}px` : undefined,
                                        transform: options.captionPos === 'Middle' ? 'translateY(-50%)' : undefined,
                                    }}
                                >
                                    <div style={{
                                         backgroundColor: options.captionBgStyle === 'Full' ? `${options.captionBgColor}${Math.round(options.captionBgOpacity * 255).toString(16).padStart(2, '0')}` : 'transparent',
                                         padding: options.captionBgStyle === 'Full' ? `${options.captionBgPadding}px` : '0px',
                                         borderRadius: '8px'
                                    }}>
                                        <p style={{
                                            fontFamily: `"${options.fontChoice}", sans-serif`,
                                            fontSize: `${options.fontSize}px`,
                                            fontWeight: options.fontBold ? 'bold' : 'normal',
                                            fontStyle: options.fontItalic ? 'italic' : 'normal',
                                            color: options.activeColor,
                                            textAlign: 'center',
                                            lineHeight: 1.2,
                                            textShadow: options.shadowOpacity > 0 ? `${options.shadowDistance}px ${options.shadowDistance}px 0px ${options.shadowColor}${Math.round(options.shadowOpacity * 255).toString(16).padStart(2, '0')}` : 'none',
                                            WebkitTextStroke: `${options.borderThickness}px ${options.outlineColor}`
                                        }}>
                                            <span style={{color: options.keywordColor}}>Live</span> Preview
                                            <br />
                                            Captions
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                <div className="flex-shrink-0 mt-4 p-3 bg-yellow-900/50 border border-yellow-700 rounded-lg">
                    <h3 className="text-md font-bold text-yellow-300 mb-2">Pre-flight QA Checklist</h3>
                     <ul className="text-xs text-yellow-200 space-y-1">
                        {QA_CHECKLIST_ITEMS.map((item, index) => (
                            <li key={index} className="flex items-center">
                                <svg className="w-4 h-4 mr-2 text-yellow-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                                {item}
                            </li>
                        ))}
                    </ul>
                </div>
                
                <div className="flex-shrink-0 mt-4 flex items-center gap-4">
                    <button
                        onClick={() => handleSubmit(false)}
                        disabled={isLoading || isFetchingAssets}
                        className="flex-grow bg-green-600 hover:bg-green-700 disabled:bg-green-800/50 disabled:cursor-not-allowed text-white font-bold py-3 px-6 rounded-lg transition-colors text-lg"
                    >
                        {isLoading ? 'Submitting...' : 'Submit Job to Backend Renderer'}
                    </button>
                    <button
                        onClick={() => handleSubmit(true)}
                        disabled={isLoading}
                        title="Run a quick test to ensure the system is working"
                        className="bg-gray-600 hover:bg-gray-700 disabled:bg-gray-800/50 text-white font-bold py-3 px-4 rounded-lg transition-colors"
                    >
                        🚬
                    </button>
                </div>
                 <div className="flex-shrink-0 mt-4 p-4 bg-gray-800 rounded-lg h-24 overflow-y-auto custom-scrollbar">
                    <p className="text-sm font-semibold text-gray-400 mb-2">Status & Logs:</p>
                     <div className="text-sm text-gray-300 font-mono whitespace-pre-wrap break-words">{statusMessage}</div>
                </div>

                {jobs.length > 0 && (
                    <div className="flex-shrink-0 mt-4 p-4 bg-gray-700/50 border border-gray-600 rounded-lg">
                        <h3 className="text-lg font-bold text-gray-300 mb-2">Submitted Jobs</h3>
                        <div className="max-h-40 overflow-y-auto custom-scrollbar space-y-2">
                            {jobs.map(job => (
                                <div key={job.id} className="p-3 bg-gray-800 rounded-md text-sm">
                                    <div className="flex justify-between items-start">
                                        <div>
                                            <p className="font-mono text-green-400 text-base">{job.id}</p>
                                            <p className="text-xs text-gray-400">Submitted: {new Date(job.createdAt).toLocaleString()}</p>
                                        </div>
                                        <span className={`px-2 py-1 text-xs font-bold rounded-full ${
                                            job.status === 'Ready' ? 'bg-green-500/20 text-green-300' :
                                            job.status === 'Rendering' ? 'bg-blue-500/20 text-blue-300 animate-pulse' :
                                            job.status === 'Error' ? 'bg-red-500/20 text-red-300' :
                                            'bg-gray-500/20 text-gray-300'
                                        }`}>{job.status}</span>
                                    </div>
                                    <div className="mt-2 pt-2 border-t border-gray-700/50 flex items-center gap-2">
                                        {job.status === 'Ready' && job.outputFile?.webViewLink && (
                                            <a href={job.outputFile.webViewLink} target="_blank" rel="noopener noreferrer" className="text-xs bg-green-600 hover:bg-green-700 text-white font-bold py-1 px-3 rounded-md transition-colors">
                                                View Video
                                            </a>
                                        )}
                                        {job.status === 'Ready' && job.outputFile?.webContentLink && (
                                            <a href={job.outputFile.webContentLink.replace('&export=download', '')} target="_blank" rel="noopener noreferrer" className="text-xs bg-gray-600 hover:bg-gray-500 text-white font-bold py-1 px-3 rounded-md transition-colors">
                                                Download
                                            </a>
                                        )}
                                        {(job.status === 'Error' || job.status === 'Pending') && (
                                            <button onClick={() => rerunJob(job.id)} className="text-xs bg-blue-600 hover:bg-blue-700 text-white font-bold py-1 px-3 rounded-md transition-colors">
                                                Re-run Job
                                            </button>
                                        )}
                                         {job.jobFile?.webViewLink && (
                                            <a href={job.jobFile.webViewLink} target="_blank" rel="noopener noreferrer" className="text-xs text-gray-400 hover:text-white hover:underline">
                                                Job File
                                            </a>
                                        )}
                                         {job.logFile?.webViewLink && (
                                            <a href={job.logFile.webViewLink} target="_blank" rel="noopener noreferrer" className="text-xs text-gray-400 hover:text-white hover:underline">
                                                Log File
                                            </a>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );

    const QuickModeUI = () => (
         <div className="flex h-screen w-full">
            {/* Left Panel: Simplified Controls */}
            <div className="w-1/3 h-screen flex flex-col p-6 bg-gray-800/50 border-r border-gray-700/50">
                <header className="mb-6 flex-shrink-0 flex justify-between items-center">
                     <div>
                        <h1 className="text-2xl font-bold text-green-400">God Mode Video Robot</h1>
                        <p className="text-sm text-gray-400">Quick Mode (AI-Powered)</p>
                    </div>
                    {isFetchingAssets ? (
                        <div className="flex items-center gap-2 text-sm text-gray-400">
                            <svg className="animate-spin h-5 w-5 text-green-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            <span>Scanning Drive...</span>
                        </div>
                    ) : (
                        <button onClick={handleSignOut} className="text-xs bg-gray-600 hover:bg-gray-700 text-gray-200 py-1 px-3 rounded-full">Sign Out</button>
                    )}
                </header>
                <div className="space-y-6">
                    <div>
                        <h2 className="text-lg font-semibold text-gray-200">Describe Your Video</h2>
                        <p className="text-sm text-gray-400 mb-4">Enter a topic and the AI will generate the script, visuals, and style for you.</p>
                        <TextArea 
                            label="Video Topic"
                            name="quickModeTopic"
                            value={quickModeTopic}
                            onChange={(e) => setQuickModeTopic(e.target.value)}
                            placeholder="e.g., 'Five amazing facts about the ocean'"
                        />
                    </div>
                    <Dropdown 
                        label="Aspect Ratio"
                        name="quickModeAspect"
                        value={quickModeAspect}
                        onChange={(e) => setQuickModeAspect(e.target.value as '9:16' | '1:1' | '16:9')}
                        options={['9:16', '1:1', '16:9']}
                    />
                    <button
                        onClick={handleQuickModeGenerate}
                        disabled={isQuickModeRunning || !quickModeTopic}
                        className="w-full bg-green-600 hover:bg-green-700 disabled:bg-green-800/50 disabled:cursor-not-allowed text-white font-bold py-3 px-4 rounded-lg transition-colors text-lg"
                    >
                        {isQuickModeRunning ? 'Generating...' : 'Generate AI Preview'}
                    </button>
                    
                    {(isQuickModeRunning || quickModeStatus.length > 0) && (
                        <div className="text-xs text-gray-400 p-3 bg-gray-900 rounded-md space-y-1">
                            {quickModeStatus.map((status, index) => <p key={index}>{status}</p>)}
                        </div>
                    )}

                    {videoUrl && lastQuickGenOptions && (
                         <div className="mt-4 p-4 border border-blue-600 bg-blue-900/50 rounded-lg text-center">
                            <p className="text-blue-200 mb-2">Your preview is ready! Switch to Pro Mode for full control.</p>
                            <button
                                onClick={handleSwitchToPro}
                                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-lg transition-colors"
                            >
                                Edit in Pro Mode
                            </button>
                        </div>
                    )}
                </div>
            </div>
             {/* Right Panel: Preview & Output */}
            <div className="w-2/3 h-screen flex flex-col p-6">
                 <div className="flex-grow flex items-center justify-center bg-black rounded-lg overflow-hidden relative" ref={previewContainerRef}>
                    {videoUrl ? (
                        <video key={videoUrl} controls autoPlay className="max-w-full max-h-full">
                            <source src={videoUrl} type="video/mp4" />
                           Your browser does not support the video tag.
                        </video>
                    ) : (
                         <div className="text-center text-gray-500">
                            <svg className="mx-auto h-12 w-12" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.55a1 1 0 011.45.89V18.11a1 1 0 01-1.45.89L15 15M4 6h10a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2z" /></svg>
                            <p className="mt-2 font-semibold">Video Preview</p>
                            <p className="text-sm">The output of your AI-generated video will appear here.</p>
                        </div>
                    )}
                </div>
                 <div className="flex-shrink-0 mt-4 p-4 bg-gray-800 rounded-lg h-24 overflow-y-auto custom-scrollbar">
                    <p className="text-sm font-semibold text-gray-400 mb-2">Status & Logs:</p>
                     <div className="text-sm text-gray-300 font-mono whitespace-pre-wrap break-words">{statusMessage}</div>
                </div>
                {storyboard.length > 0 && (
                     <div className="flex-shrink-0 mt-4 p-4 bg-purple-900/50 border border-purple-700 rounded-lg">
                        <h3 className="text-lg font-bold text-purple-300 mb-2">Script & Storyboard</h3>
                        <div className="max-h-40 overflow-y-auto custom-scrollbar space-y-2 text-sm">
                           <p className="whitespace-pre-wrap">{storyboard[0]?.dialogue}</p>
                        </div>
                    </div>
                )}
            </div>
        </div>
    )

    if (!isAppReady) {
        return (
            <div className="flex items-center justify-center h-screen w-screen">
                <div className="text-center">
                    <svg className="animate-spin h-8 w-8 text-green-400 mx-auto" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    <p className="mt-2 text-gray-400">Initializing App...</p>
                </div>
            </div>
        );
    }

    return (
        <div className="h-screen bg-gray-900 text-gray-200 font-sans flex flex-col">
           
            {!isSignedIn ? (
                 <DriveAuthWall />
            ) : (
                <>
                {/* Mode Selector */}
                <div className="flex-shrink-0 bg-gray-900/80 backdrop-blur-sm border-b border-gray-700 z-10 p-2 flex justify-center items-center gap-4">
                    <span className="text-sm font-medium text-gray-300">Select Mode:</span>
                    <div className="flex items-center bg-gray-800 rounded-full p-1">
                        <button
                            onClick={() => setAppMode('Quick')}
                            className={`px-4 py-1.5 text-sm font-semibold rounded-full transition-colors duration-300 ${appMode === 'Quick' ? 'bg-green-500 text-white' : 'text-gray-300 hover:bg-gray-700'}`}
                        >
                            🚀 Quick Mode (AI)
                        </button>
                        <button
                            onClick={() => setAppMode('Pro')}
                            className={`px-4 py-1.5 text-sm font-semibold rounded-full transition-colors duration-300 ${appMode === 'Pro' ? 'bg-green-500 text-white' : 'text-gray-300 hover:bg-gray-700'}`}
                        >
                            🛠️ Pro Mode (Manual)
                        </button>
                    </div>
                </div>
                
                <main className="flex-grow overflow-hidden">
                    {appMode === 'Quick' ? <QuickModeUI /> : <ProModeUI />}
                </main>
                </>
            )}
        </div>
    );
};

export default App;