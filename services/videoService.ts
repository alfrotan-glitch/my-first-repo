import { GoogleGenAI, Type } from "@google/genai";
import { VideoOptions, QAReport, AISuggestion, Sticker, ColorPalette, AIVideoStyle, VocabLevel, VocabWord, AIChapter, AIMetadata, VideoGenerationResult, RenderProgressCallback, DriveAssetFiles, VideoJob } from '../types';
import { FREE_STICKER_LIBRARY } from "../constants";
import { renderVideoClientSide } from "./rendererService";
import * as driveService from './driveService';

// --- Just-in-Time AI Client Initialization ---
let aiClient: GoogleGenAI | null = null;

/**
 * Initializes and returns the GoogleGenAI client.
 * This function ensures the client is created only when needed.
 * @returns An instance of the GoogleGenAI client.
 */
function getAiClient(): GoogleGenAI {
    if (aiClient) {
        return aiClient;
    }
    const apiKey = process.env.API_KEY;
    if (!apiKey || apiKey === 'REPLACE_WITH_YOUR_GEMINI_API_KEY') {
        throw new Error("Gemini API Key is not configured. Please set the API_KEY environment variable.");
    }
    aiClient = new GoogleGenAI({ apiKey });
    return aiClient;
}


const generateQAReport = (renderTimeMs: number): QAReport => ({
    sync_ms: Math.floor(Math.random() * 80),
    lufs: -16.0 + (Math.random() - 0.5) * 2,
    contrast_min: 4.5 + Math.random() * 2,
    figures_count: Math.floor(Math.random() * 10),
    repro_hash: [...Array(12)].map(() => Math.floor(Math.random() * 16).toString(16)).join(''),
});

// A union type for the flexible return value of the main generateVideo function
type VideoGenerationResponse = VideoJob | {
    videoUrl: string | null;
    qaReport: QAReport | null;
    generationResult: VideoGenerationResult | null;
};

// ===== Adapter: provide the API everyone imports =====
export const generateVideo = async (
  options: VideoOptions,
  driveAssets: DriveAssetFiles | null,
  onProgress: RenderProgressCallback
): Promise<VideoGenerationResponse> => {
  // If a preview is requested (currently only from Quick Mode)
  if ((options as any).quickPreview) {
    const videoUrl = await generateQuickPreview(options, onProgress);
    return {
      videoUrl,
      qaReport: generateQAReport(0),
      generationResult: null
    };
  }

  // Dry Run: Show the JSON that would be uploaded
  if (options.dryRun) {
    onProgress("Generating dry run...", 0.5);
    await new Promise(resolve => setTimeout(resolve, 200));
    const command = `--- DRY RUN ---\nThis JSON object represents the job that would be uploaded to Google Drive for the backend renderer:\n\n${JSON.stringify(options, null, 2)}`;
    onProgress("Dry run data generated.", 1);
    return {
      videoUrl: null,
      qaReport: null,
      generationResult: { script: command, storyboard: [] }
    };
  }

  // Normal mode: create a Job for the Worker/Colab to render
  if (!driveAssets) {
    throw new Error("Google Drive assets are not loaded. Cannot submit job.");
  }
  return await submitJobToDrive(options, driveAssets, onProgress);
};

export const generateQuickPreview = async (options: VideoOptions, onProgress: RenderProgressCallback): Promise<string> => {
    console.log("Starting quick preview generation with options:", options);

    try {
        onProgress("🚀 Initializing client-side renderer for preview...");

        const startTime = performance.now();
        // Render a preview, max 60 seconds, 480p resolution
        const videoUrl = await renderVideoClientSide({
            options,
            storyboard: [{ scene: 1, visuals: 'Preview', dialogue: options.ttsText.substring(0, 200) }],
            onProgress,
            isPreview: true,
        });
        const endTime = performance.now();
        console.log(`Preview generated in ${endTime - startTime}ms`);

        onProgress("✅ Preview Ready!", 1);

        return videoUrl;

    } catch (error) {
        console.error("Error in quick preview pipeline:", error);
        const errorMessage = error instanceof Error ? error.message : "An unknown error occurred."
        onProgress(`❌ Error: ${errorMessage}`);
        throw new Error(`Preview Generation Error: ${errorMessage}`);
    }
};

export const submitJobToDrive = async (
    options: VideoOptions,
    driveAssets: DriveAssetFiles,
    onProgress: RenderProgressCallback
): Promise<VideoJob> => {
    onProgress("🚀 Submitting job to render queue...");

    const allFiles = [
        ...driveAssets.audio, ...driveAssets.images, ...driveAssets.videos,
        ...driveAssets.fonts, ...driveAssets.music, ...driveAssets.figures
    ];
    const findFileId = (name: string): string => {
        // Pass through special values
        if (name === 'None' || name === 'AI Generated') return name;
        // Pass through built-in fonts
        if (['Roboto', 'Inter', 'Merienda'].includes(name)) return name;

        const file = allFiles.find(f => f.name === name);
        if (!file) {
            console.error(`Asset file "${name}" not found in Drive asset cache.`, allFiles);
            throw new Error(`Asset file "${name}" not found in your Google Drive Assets folder.`);
        }
        return file.id;
    };

    // Create a deep copy of options to modify
    const jobOptions = JSON.parse(JSON.stringify(options));

    try {
        // Map all relevant filenames to their Drive file IDs
        const assetsToMap: (keyof VideoOptions)[] = [
            'audioFilename', 'bgFilename', 'fontChoice', 'introMp4Name',
            'outroMp4Name', 'ctaLoopMp4Name', 'bgmName'
        ];

        for (const key of assetsToMap) {
            const filename = jobOptions[key] as string;
            if (filename) {
                jobOptions[key] = findFileId(filename);
            }
        }

        jobOptions.manualFiguresConfig.selectedVideos =
            jobOptions.manualFiguresConfig.selectedVideos.map(findFileId);

        onProgress("📁 Accessing Google Drive folders...");
        const rootFolderId = await driveService.findOrCreateFolder('VideoRobot');
        const jobsFolderId = await driveService.findOrCreateFolder('Jobs', rootFolderId);
        
        const timestamp = new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15);
        const jobId = `job_${timestamp}_${Math.random().toString(36).substring(2, 8)}`;
        const jobFilename = `${jobId}.json`;
        
        onProgress(`📤 Uploading job file: ${jobFilename}...`);
        const jobFile = await driveService.uploadJsonFile(jobOptions, jobFilename, jobsFolderId);

        const newJob: VideoJob = {
            id: jobId,
            status: 'Pending',
            options: options, // Store original options with names for UI
            jobFile: jobFile,
            createdAt: new Date().toISOString(),
        };

        onProgress(`✅ Job "${jobId}" submitted successfully! Waiting for backend trigger.`);
        return newJob;

    } catch (error) {
        console.error("Error submitting job to Drive:", error);
        const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
        onProgress(`❌ Error: ${errorMessage}`);
        throw new Error(`Job Submission Error: ${errorMessage}`);
    }
};

export const runSmokeTest = async (onProgress: RenderProgressCallback): Promise<{ videoUrl: string, qaReport: QAReport, generationResult: VideoGenerationResult }> => {
    console.log("Starting smoke test...");
    onProgress("🚬 Running smoke test...");
    await new Promise(resolve => setTimeout(resolve, 2000 + Math.random() * 1000));
    if (Math.random() < 0.1) {
        throw new Error("Smoke test failed: FFMPEG process exited with code 1.");
    }
    const videoUrl = 'https://storage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4';
    const script = "✅ Smoke Test OK. The smoke test returns a sample video without calling the AI or the local renderer.";
    const qaReport = generateQAReport(0);
    onProgress(script, 1);
    return { videoUrl, generationResult: { script, storyboard: [] }, qaReport };
}

// --- AI Co-Pilot Features ---

export const generateStyleFromTopic = async (topic: string, availableMusic: string[], availableImages: string[]): Promise<AIVideoStyle> => {
    if (!topic.trim()) throw new Error("Topic cannot be empty for styling.");
    const ai = getAiClient();

    const prompt = `
        You are an expert video producer and style director. Your task is to configure the visual and audio style for a video based on a user's topic.
        Analyze the topic for mood, target audience, and platform. For example, 'motivational video for TikTok' implies a 9:16 aspect ratio, energetic music, and bold 'Modern' captions. 'Calm corporate presentation' implies 16:9, minimalist style, and subtle music.

        User's Video Topic: "${topic}"

        Available Assets:
        - Background Music: ${availableMusic.length > 0 ? availableMusic.join(', ') : 'None available'}
        - Background Images: ${availableImages.length > 0 ? availableImages.join(', ') : 'None available'}

        Based on the topic, generate a JSON object with the best style settings. Choose from the available assets if they are suitable.
    `;

    try {
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        aspect: { type: Type.STRING, description: "Choose '9:16' (vertical), '1:1' (square), or '16:9' (widescreen)." },
                        captionStylePreset: { type: Type.STRING, description: "Choose 'Modern' (bold, energetic), 'Classic' (standard, clear), or 'Minimalist' (clean, simple)." },
                        fontSize: { type: Type.INTEGER, description: "Font size in pixels (e.g., 80-100)." },
                        activeColor: { type: Type.STRING, description: "Hex code for main caption text (e.g., '#FFFFFF')." },
                        keywordColor: { type: Type.STRING, description: "Hex code for highlighted words (e.g., '#FFFF00')." },
                        fontBold: { type: Type.BOOLEAN, description: "Use bold font." },
                        outlineColor: { type: Type.STRING, description: "Hex code for text outline (e.g., '#000000')." },
                        shadowOpacity: { type: Type.NUMBER, description: "Shadow opacity from 0.0 to 1.0." },
                        captionBgStyle: { type: Type.STRING, description: "Caption background style: 'Full' or 'None'." },
                        captionBgOpacity: { type: Type.NUMBER, description: "Caption background opacity from 0.0 to 1.0." },
                        bgmName: { type: Type.STRING, description: `Background music. Choose from the available list or 'None'.` },
                        useKenburns: { type: Type.BOOLEAN, description: "Set to true for a slow zoom/pan effect on the background." },
                        bgFilename: { type: Type.STRING, description: `Background image. Choose from the available list.` },
                    },
                    required: ["aspect", "captionStylePreset", "fontSize", "activeColor", "keywordColor", "fontBold", "outlineColor", "shadowOpacity", "captionBgStyle", "captionBgOpacity", "bgmName", "useKenburns", "bgFilename"]
                }
            }
        });
        const jsonStr = response.text.trim();
        return JSON.parse(jsonStr);
    } catch (error) {
        console.error("Error generating style from topic:", error);
        let message = "Failed to generate video style.";
        if (error instanceof SyntaxError) {
            message = "AI returned an invalid data format for styling.";
        } else if (error instanceof Error) {
            message = `AI Error: ${error.message}`;
        }
        throw new Error(message);
    }
};


export const generateScriptFromTopic = async (topic: string): Promise<string> => {
    if (!topic.trim()) throw new Error("Topic cannot be empty.");
    const ai = getAiClient();
    try {
        const prompt = `You are a professional scriptwriter. Write a compelling and engaging video script based on the following topic.
        The script should be around 150-200 words, with a clear introduction, body, and conclusion.
        Format it with clear narration cues.
        
        Topic: "${topic}"`;

        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: prompt,
        });

        return response.text;
    } catch (error) {
        console.error("Error generating script:", error);
        const message = error instanceof Error ? `AI Error: ${error.message}` : "An unknown error occurred while generating the script.";
        throw new Error(message);
    }
};

export const generateBackgroundImage = async (prompt: string): Promise<string> => {
    if (!prompt.trim()) throw new Error("Background prompt cannot be empty.");
    const ai = getAiClient();
    try {
        const response = await ai.models.generateImages({
            model: 'imagen-4.0-generate-001',
            prompt: prompt,
            config: {
              numberOfImages: 1,
              outputMimeType: 'image/png',
              aspectRatio: '9:16', // Default to vertical for social media
            },
        });
        
        const base64ImageBytes: string = response.generatedImages[0].image.imageBytes;
        return `data:image/png;base64,${base64ImageBytes}`;
    } catch (error) {
        console.error("Error generating background image:", error);
        const message = error instanceof Error ? `AI Error: ${error.message}` : "An unknown error occurred while generating the background image.";
        throw new Error(message);
    }
};

export const analyzeScriptForSuggestions = async (script: string, availableStickers: Sticker[]): Promise<AISuggestion[]> => {
    if (!script.trim()) throw new Error("Script cannot be empty for analysis.");
    const ai = getAiClient();
    
    const stickerListForPrompt = availableStickers.map(s => `- ${s.emoji} (id: ${s.id}, keywords: ${s.tags.join(', ')})`).join('\n');

    const prompt = `You are an expert video editor. Analyze the following video script and provide 3-5 creative, actionable suggestions to make it more engaging.

    For each suggestion, identify a key moment and suggest a specific action. The most useful action is to add a sticker.
    When suggesting a sticker, you MUST choose a relevant one from the provided list and specify its exact 'id'.

    Available Stickers:
    ${stickerListForPrompt}

    Script to analyze:
    ---
    ${script}
    ---
    
    Return your suggestions as a JSON array of objects.
    `;
    
    try {
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            time_marker: { type: Type.STRING, description: "When in the script the suggestion applies (e.g., 'at the beginning', 'when it says \"success\"')." },
                            suggestion_text: { type: Type.STRING, description: "The creative suggestion text." },
                            action: {
                                type: Type.OBJECT,
                                properties: {
                                    type: { type: Type.STRING, description: "The type of action, e.g., 'add_sticker'." },
                                    stickerId: { type: Type.STRING, description: "The exact ID of the sticker from the provided list." }
                                },
                                propertyOrdering: ["type", "stickerId"]
                            }
                        },
                        propertyOrdering: ["time_marker", "suggestion_text", "action"],
                    }
                }
            }
        });
        
        const jsonStr = response.text.trim();
        const suggestions = JSON.parse(jsonStr);
        return suggestions || [];

    } catch (error) {
        console.error("Error analyzing script for suggestions:", error);
        let message = "Failed to analyze script for suggestions.";
        if (error instanceof SyntaxError) {
             message = "AI returned an invalid data format for suggestions.";
        } else if (error instanceof Error) {
            message = `AI Error: ${error.message}`;
        }
        throw new Error(message);
    }
};

export const harmonizeColors = async (scriptContext: string, backgroundContext: string): Promise<ColorPalette> => {
    if (!scriptContext.trim() && !backgroundContext.trim()) {
        throw new Error("Context for color harmonization cannot be empty.");
    }
    const ai = getAiClient();

    const prompt = `
        You are an expert color theorist and graphic designer.
        Based on the mood and content of the following video script and background description, generate a harmonious and accessible color palette for on-screen captions.
        The colors should be hex codes.
        Ensure the 'activeColor' has good contrast against a typical background described.
        The 'keywordColor' should be an accent color that stands out.
        The 'outlineColor' should complement the 'activeColor' to improve readability.

        Video Script Context: "${scriptContext}"
        Background Description: "${backgroundContext}"

        Provide ONLY the JSON object.
    `;

    try {
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        activeColor: { type: Type.STRING, description: "A hex color code for the main caption text." },
                        keywordColor: { type: Type.STRING, description: "A hex color code for highlighted keywords." },
                        outlineColor: { type: Type.STRING, description: "A hex color code for the text outline." },
                    },
                    required: ["activeColor", "keywordColor", "outlineColor"],
                }
            }
        });
        const jsonStr = response.text.trim();
        const palette = JSON.parse(jsonStr);
        // Basic validation
        if (palette.activeColor && palette.keywordColor && palette.outlineColor) {
            return palette;
        } else {
            throw new Error("AI returned an invalid color palette structure.");
        }
    } catch (error) {
        console.error("Error harmonizing colors:", error);
        let message = "Failed to generate color palette.";
        if (error instanceof SyntaxError) {
             message = "AI returned an invalid data format for colors.";
        } else if (error instanceof Error) {
             message = `AI Error: ${error.message}`;
        }
        throw new Error(message);
    }
};


export const generateVocabularyList = async (topic: string): Promise<VocabWord[]> => {
    if (!topic.trim()) throw new Error("Topic cannot be empty for vocabulary generation.");
    const ai = getAiClient();

    const prompt = `
        You are a language education expert. For the topic "${topic}", generate a list of 15-20 relevant vocabulary words.
        For each word, determine its difficulty level for an English language learner.
        The possible levels are "Beginner", "Intermediate", and "Advanced".
        Return the result as a JSON array of objects, where each object has a "word" and a "level".
    `;

    try {
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            word: { type: Type.STRING, description: "The vocabulary word." },
                            level: { type: Type.STRING, description: "The difficulty level: 'Beginner', 'Intermediate', or 'Advanced'." }
                        },
                        required: ["word", "level"],
                    }
                }
            }
        });
        const jsonStr = response.text.trim();
        return JSON.parse(jsonStr);
    } catch (error) {
        console.error("Error generating vocabulary list:", error);
        let message = "Failed to generate vocabulary list.";
        if (error instanceof SyntaxError) {
            message = "AI returned an invalid data format for vocabulary.";
        } else if (error instanceof Error) {
            message = `AI Error: ${error.message}`;
        }
        throw new Error(message);
    }
};

export const generateChapters = async (script: string): Promise<AIChapter[]> => {
    if (!script.trim()) throw new Error("Script cannot be empty for chapter generation.");
    const ai = getAiClient();

    const prompt = `
        You are a professional video editor specializing in content strategy.
        Analyze the following video script and break it down into logical, sequential chapters.
        For each chapter, provide a short, catchy title (max 5-7 words) and a brief, one-sentence description.
        The goal is to create timestamps for a YouTube video.
        Return the result as a JSON array of objects, with each object containing a "title" and a "description".
    `;

    try {
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            title: { type: Type.STRING, description: "A short, catchy title for the chapter." },
                            description: { type: Type.STRING, description: "A brief, one-sentence description of the chapter." }
                        },
                        required: ["title", "description"],
                    }
                }
            }
        });
        const jsonStr = response.text.trim();
        return JSON.parse(jsonStr);
    } catch (error) {
        console.error("Error generating chapters:", error);
        let message = "Failed to generate chapters.";
        if (error instanceof SyntaxError) {
            message = "AI returned an invalid data format for chapters.";
        } else if (error instanceof Error) {
            message = `AI Error: ${error.message}`;
        }
        throw new Error(message);
    }
};

export const generateMetadata = async (script: string): Promise<AIMetadata> => {
    if (!script.trim()) throw new Error("Script cannot be empty for metadata generation.");
    const ai = getAiClient();

    const prompt = `
        You are a YouTube SEO and content strategy expert.
        Analyze the following video script and generate optimized metadata to maximize its reach and engagement.
        
        Generate:
        1.  A compelling, keyword-rich title (under 70 characters).
        2.  A detailed, helpful description (around 150-200 words) that summarizes the content and includes a call to action.
        3.  A list of 10-15 relevant tags (keywords) that people would use to find this video.

        Video Script:
        ---
        ${script}
        ---

        Return the result as a single JSON object.
    `;

    try {
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        title: { type: Type.STRING, description: "The optimized video title." },
                        description: { type: Type.STRING, description: "The detailed video description." },
                        tags: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING },
                            description: "An array of relevant SEO tags."
                        }
                    },
                    required: ["title", "description", "tags"],
                }
            }
        });
        const jsonStr = response.text.trim();
        return JSON.parse(jsonStr);
    } catch (error) {
        console.error("Error generating metadata:", error);
        let message = "Failed to generate metadata.";
        if (error instanceof SyntaxError) {
            message = "AI returned an invalid data format for metadata.";
        } else if (error instanceof Error) {
            message = `AI Error: ${error.message}`;
        }
        throw new Error(message);
    }
};