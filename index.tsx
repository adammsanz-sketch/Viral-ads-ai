import { GoogleGenAI, GenerateContentResponse } from "@google/genai";
import React, { useState, useEffect, useCallback } from 'react';
import ReactDOM from 'react-dom/client';

declare var JSZip: any;

type Scene = {
    id: number;
    prompt: string;
    image: string | null;
    variations: string[];
    json: object | null;
    video: string | null;
    status: 'idle' | 'generating-image' | 'generating-json' | 'json-done' | 'image-done' | 'generating-variations' | 'animating' | 'video-done' | 'error';
    error: string | null;
};

type AdOptions = {
    music: string[];
    pacing: string[];
};

const statusDescriptions: { [key in Scene['status']]: string } = {
    'idle': 'This scene is waiting for its prompt.',
    'generating-image': 'The AI is creating a unique image based on the scene prompt.',
    'generating-json': 'The AI is writing a technical script for video animation.',
    'generating-variations': 'The AI is creating three new visual variations of the main image.',
    'animating': 'The Veo model is generating a video. This can take a minute or two.',
    'image-done': 'Image generation is complete. You can now generate variations or animate.',
    'json-done': 'The animation script is ready. You can now animate the image.',
    'video-done': 'The video has been successfully generated and is ready for playback or export.',
    'error': 'Something went wrong during this step. Check the message and retry.',
};

const filterDescriptions = {
    all: "Show all scenes, regardless of their status.",
    generated: "Show only scenes that have a successfully generated image.",
    pending: "Show scenes that have a prompt but are waiting for image generation.",
    error: "Show only scenes that have encountered an error.",
};

const App = () => {
    const [productImages, setProductImages] = useState<{ id: string, file: File, data: string }[]>([]);
    const [aspectRatio, setAspectRatio] = useState('9:16');
    const [creativeConcept, setCreativeConcept] = useState('');
    const [poster, setPoster] = useState<{ url: string } | null>(null);
    const [scenes, setScenes] = useState<Scene[]>(Array(8).fill(null).map((_, i) => ({ id: i, prompt: '', image: null, variations: [], json: null, video: null, status: 'idle', error: null })));
    const [sceneFilter, setSceneFilter] = useState('all');
    
    const [globalLoading, setGlobalLoading] = useState<{ [key: string]: boolean }>({
        concept: false,
        poster: false,
        scenePrompts: false,
        exporting: false,
        generatingAllImages: false,
        imageProcessing: false,
        adOptions: false,
    });

    const [progress, setProgress] = useState<{ [key: number]: number }>({});
    const [isVeoKeySelected, setIsVeoKeySelected] = useState(false);
    const [isAgentEnabled, setIsAgentEnabled] = useState(false);
    const [hasAgentTriggered, setHasAgentTriggered] = useState(false);
    const [isDirectorModalOpen, setIsDirectorModalOpen] = useState(false);
    const [adOptions, setAdOptions] = useState<AdOptions | null>(null);
    const [selectedAdOptions, setSelectedAdOptions] = useState<{music: string | null, pacing: string | null}>({ music: null, pacing: null });
    
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

    const checkVeoKey = useCallback(async () => {
        if (window.aistudio && await window.aistudio.hasSelectedApiKey()) {
            setIsVeoKeySelected(true);
        }
    }, []);

    useEffect(() => {
        checkVeoKey();
    }, [checkVeoKey]);

    const triggerAIDirector = async () => {
        if (!creativeConcept) return;
        setGlobalLoading(prev => ({ ...prev, adOptions: true }));
        setIsDirectorModalOpen(true);
        try {
            const prompt = `Based on the ad concept: "${creativeConcept}", suggest 3 music styles and 2 pacing options for the final video ad. Respond with ONLY a valid JSON object with two keys: "music" and "pacing", where each key holds an array of short, descriptive strings.`;
            const response = await ai.models.generateContent({
                model: 'gemini-3-pro-preview',
                contents: prompt,
                config: { responseMimeType: 'application/json' },
            });
            const options = JSON.parse(response.text || '{}');
            setAdOptions(options);
            setSelectedAdOptions({ music: options.music?.[0], pacing: options.pacing?.[0] });
        } catch (error) {
            console.error("Failed to get AI Director options:", error);
            // Fallback options
            const fallbackOptions = {
                music: ["Upbeat Electronic", "Cinematic Orchestral", "Lo-fi Chill"],
                pacing: ["Fast & Energetic", "Slow & Dramatic"]
            };
            setAdOptions(fallbackOptions);
            setSelectedAdOptions({ music: fallbackOptions.music?.[0], pacing: fallbackOptions.pacing?.[0] });
        } finally {
            setGlobalLoading(prev => ({ ...prev, adOptions: false }));
        }
    };

    const handleFinalCompile = () => {
        alert(`Compiling ad with Music: "${selectedAdOptions.music}" and Pacing: "${selectedAdOptions.pacing}". This feature is coming soon!`);
        setIsDirectorModalOpen(false);
    };

    useEffect(() => {
        const allVideosGenerated = scenes.every(s => s.video);
        if (isAgentEnabled && allVideosGenerated && !hasAgentTriggered) {
            triggerAIDirector();
            setHasAgentTriggered(true); 
        }
    }, [scenes, isAgentEnabled, hasAgentTriggered]);

    const dataURLtoFile = async (dataurl: string, filename: string): Promise<File> => {
        const res = await fetch(dataurl);
        const blob = await res.blob();
        return new File([blob], filename, { type: blob.type });
    }

    const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        if (event.target.files) {
            const files = Array.from(event.target.files);
            const newImages = files.map((file: File) => ({
                id: `${file.name}-${Date.now()}`,
                file: file,
                data: URL.createObjectURL(file), // Temporary URL for immediate display
            }));
    
            setProductImages(prev => [...prev, ...newImages]);
            setGlobalLoading(prev => ({ ...prev, imageProcessing: true }));
    
            try {
                const processingPromises = newImages.map(async (image) => {
                    const imagePart = await fileToGenerativePart(image.file);
                    const prompt = "Remove the background from this image. The main subject should be preserved on a transparent background. Output a PNG file.";
    
                    const response = await ai.models.generateContent({
                        model: 'gemini-2.5-flash-image',
                        contents: { parts: [imagePart, { text: prompt }] },
                    });
    
                    const resultPart = response.candidates?.[0]?.content.parts.find(p => p.inlineData);
                    if (resultPart?.inlineData) {
                        const newDataUrl = `data:${resultPart.inlineData.mimeType};base64,${resultPart.inlineData.data}`;
                        const newFile = await dataURLtoFile(newDataUrl, image.file.name);
                        return { ...image, data: newDataUrl, file: newFile };
                    }
                    return image; // Return original if processing fails
                });
    
                const processedImages = await Promise.all(processingPromises);
    
                setProductImages(currentImages => {
                    const updatedImages = [...currentImages];
                    processedImages.forEach(pImg => {
                        const index = updatedImages.findIndex(img => img.id === pImg.id);
                        if (index !== -1) {
                            updatedImages[index] = pImg;
                        }
                    });
                    return updatedImages;
                });
    
            } catch (error) {
                console.error("Error removing backgrounds:", error);
                alert("Failed to remove backgrounds from some images.");
            } finally {
                setGlobalLoading(prev => ({ ...prev, imageProcessing: false }));
            }
        }
    };

    const fileToGenerativePart = async (file: File) => {
        const base64EncodedDataPromise = new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
            reader.readAsDataURL(file);
        });
        return {
            inlineData: { data: await base64EncodedDataPromise, mimeType: file.type },
        };
    };

    const handleGenerateConcept = async () => {
        if (productImages.length === 0) return;
        setGlobalLoading(prev => ({ ...prev, concept: true }));
        try {
            const imageParts = await Promise.all(productImages.map(img => fileToGenerativePart(img.file)));
            const prompt = "Analyze the provided product image(s). Create a concise, 300-character creative concept for a viral ad. Describe a story, lighting, camera mood, and invent a tagline. The style should be consistent with the 'Nano Banana' look: clean, vibrant, and slightly stylized.";
            
            const response = await ai.models.generateContent({
                model: 'gemini-3-pro-preview',
                contents: { parts: [...imageParts, { text: prompt }] },
            });
            
            setCreativeConcept(response.text || '');
        } catch (error) {
            console.error("Error generating concept:", error);
            alert("Failed to generate concept. Check console for details.");
        } finally {
            setGlobalLoading(prev => ({ ...prev, concept: false }));
        }
    };

    const handleGeneratePoster = async () => {
        setGlobalLoading(prev => ({ ...prev, poster: true }));
        try {
            const imageParts = await Promise.all(productImages.map(img => fileToGenerativePart(img.file)));
            const prompt = `Create a poster for the product in the image, following this creative concept: "${creativeConcept}". The product should be the hero. The background and styling should be eye-catching and viral-worthy. The image should be clean, removing any original background.`;

            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash-image',
                contents: { parts: [...imageParts, { text: prompt }] },
                config: { imageConfig: { aspectRatio } },
            });
            
            const imagePart = response.candidates?.[0]?.content.parts.find(p => p.inlineData);
            if (imagePart?.inlineData) {
                const imageUrl = `data:${imagePart.inlineData.mimeType};base64,${imagePart.inlineData.data}`;
                setPoster({ url: imageUrl });
                handleGenerateScenePrompts();
            } else {
                 throw new Error("No image generated in the response.");
            }

        } catch (error) {
            console.error("Error generating poster:", error);
            alert("Failed to generate poster. Check console for details.");
        } finally {
            setGlobalLoading(prev => ({ ...prev, poster: false }));
        }
    };
    
    const handleGenerateScenePrompts = async () => {
        setGlobalLoading(prev => ({ ...prev, scenePrompts: true }));
        try {
            const prompt = `Based on this creative concept: "${creativeConcept}", generate 8 distinct scene prompts for a short video ad. Each prompt must describe an action and lighting, ensuring visual continuity. Output as a numbered list. Example: 1. A dynamic close-up of the product...`;
            
            const response = await ai.models.generateContent({
                model: 'gemini-3-pro-preview',
                contents: prompt,
            });

            const prompts = (response.text || '')
                .split('\n')
                .map(line => line.replace(/^\d+\.\s*/, '').trim())
                .filter(line => line.length > 10);
            
            setScenes(prev => prev.map((scene, i) => ({ ...scene, prompt: prompts[i] || "Failed to generate prompt." })));

        } catch (error) {
            console.error("Error generating scene prompts:", error);
        } finally {
             setGlobalLoading(prev => ({ ...prev, scenePrompts: false }));
        }
    };
    
    const updateSceneStatus = (id: number, status: Scene['status'], data: Partial<Scene> = {}) => {
        setScenes(prev => prev.map(s => s.id === id ? { ...s, status, ...data } : s));
    };

    const handleGenerateSceneImage = async (id: number, scenePrompt: string) => {
        updateSceneStatus(id, 'generating-image', { error: null });
        setProgress(prev => ({ ...prev, [id]: 0 }));
        const interval = setInterval(() => {
            setProgress(prev => {
                const current = prev[id] || 0;
                if (current >= 95) return prev;
                return { ...prev, [id]: current + 5 };
            });
        }, 750);

        try {
            const imageParts = await Promise.all(productImages.map(img => fileToGenerativePart(img.file)));
            const prompt = `Generate an image for a video scene. The product from the image provided must be present. The scene is: "${scenePrompt}". Maintain a consistent 'Nano Banana' style. Remove the product's original background and place it naturally in the new scene.`;
            
            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash-image',
                contents: { parts: [...imageParts, { text: prompt }] },
                config: { imageConfig: { aspectRatio } },
            });

            const imagePart = response.candidates?.[0]?.content.parts.find(p => p.inlineData);
            if (imagePart?.inlineData) {
                const imageUrl = `data:${imagePart.inlineData.mimeType};base64,${imagePart.inlineData.data}`;
                setProgress(prev => ({ ...prev, [id]: 100 }));
                updateSceneStatus(id, 'image-done', { image: imageUrl });
                await handleGenerateVeoJson(id, scenePrompt);
            } else {
                 throw new Error("No image returned from API.");
            }
        } catch (error: any) {
            console.error(`Error generating image for scene ${id}:`, error);
            updateSceneStatus(id, 'error', { error: `Image Failed: Could not generate the visual for this scene. The AI reported: "${error.message}"` });
        } finally {
            clearInterval(interval);
            setTimeout(() => {
                setProgress(prev => {
                    const newState = { ...prev };
                    delete newState[id];
                    return newState;
                });
            }, 500);
        }
    };

    const handleGenerateAllSceneImages = async () => {
        setGlobalLoading(prev => ({ ...prev, generatingAllImages: true }));
        const scenesToGenerate = scenes.filter(s => s.prompt && !s.image);
        const generationPromises = scenesToGenerate.map(scene => handleGenerateSceneImage(scene.id, scene.prompt));
        try {
            await Promise.all(generationPromises);
        } catch (error) {
            console.error("Error during batch image generation:", error);
            alert("An error occurred while generating all images. Some may have failed.");
        } finally {
            setGlobalLoading(prev => ({ ...prev, generatingAllImages: false }));
        }
    };
    
    const handleGenerateVeoJson = async (id: number, scenePrompt: string) => {
        updateSceneStatus(id, 'generating-json');
        try {
            const prompt = `Based on this scene prompt: "${scenePrompt}", generate a JSON object for a Veo-3 video generation request. The JSON should have four keys: "camera" (e.g., "Medium shot"), "lens" (e.g., "35mm"), "movement" (e.g., "Slow push-in"), and "lighting" (e.g., "Golden hour, soft shadows"). Provide only the JSON object.`;
            
            const response = await ai.models.generateContent({
                model: 'gemini-3-pro-preview',
                config: { responseMimeType: 'application/json' },
                contents: prompt,
            });
            
            const jsonText = (response.text || '').trim();
            const jsonObj = JSON.parse(jsonText);
            updateSceneStatus(id, 'json-done', { json: jsonObj });
        } catch (error: any) {
            console.error(`Error generating JSON for scene ${id}:`, error);
            let errorMessage = `The AI reported: "${error.message}"`;
            if (error instanceof SyntaxError) {
                errorMessage = "The AI returned an invalid script format. Please try regenerating."
            }
            updateSceneStatus(id, 'error', { error: `JSON Script Failed: ${errorMessage}` });
        }
    };

    const handleGenerateVariations = async (id: number, sceneImage: string, scenePrompt: string) => {
        updateSceneStatus(id, 'generating-variations', { error: null });
        setProgress(prev => ({ ...prev, [id]: 0 }));
        const interval = setInterval(() => {
            setProgress(prev => {
                const current = prev[id] || 0;
                if (current >= 95) return prev;
                return { ...prev, [id]: current + 5 };
            });
        }, 700);

        try {
            const base64Data = sceneImage.split(',')[1];
            const imagePart = {
                inlineData: { data: base64Data, mimeType: 'image/png' },
            };
            const textPart = {
                text: `Generate a creative variation of this scene. Keep the core product and subject, but alter the camera angle, lighting, or background details slightly. Original prompt for context: "${scenePrompt}"`,
            };
    
            const variationPromises = Array(3).fill(null).map(() =>
                ai.models.generateContent({
                    model: 'gemini-2.5-flash-image',
                    contents: { parts: [imagePart, textPart] },
                    config: { imageConfig: { aspectRatio } },
                })
            );
    
            const responses = await Promise.all(variationPromises);
    
            const newVariations = responses.map(response => {
                const imgPart = response.candidates?.[0]?.content.parts.find(p => p.inlineData);
                if (imgPart?.inlineData) {
                    return `data:${imgPart.inlineData.mimeType};base64,${imgPart.inlineData.data}`;
                }
                return null;
            }).filter((v): v is string => v !== null);
            
            setProgress(prev => ({ ...prev, [id]: 100 }));
            setScenes(prev => prev.map(s => s.id === id ? { ...s, variations: [...s.variations, ...newVariations], status: 'image-done' } : s));
    
        } catch (error) {
            console.error(`Error generating variations for scene ${id}:`, error);
            alert("Failed to generate variations.");
            updateSceneStatus(id, 'image-done');
        } finally {
            clearInterval(interval);
            setTimeout(() => {
                setProgress(prev => {
                    const newState = { ...prev };
                    delete newState[id];
                    return newState;
                });
            }, 500);
        }
    };
    
    const handlePromoteVariation = (sceneId: number, variationToPromoteUrl: string) => {
        setScenes(prevScenes => {
            return prevScenes.map(scene => {
                if (scene.id === sceneId) {
                    const currentMainImage = scene.image;
                    if (!currentMainImage) return scene; 

                    const variationIndex = scene.variations.findIndex(v => v === variationToPromoteUrl);
                    if (variationIndex === -1) return scene;

                    const newVariations = [...scene.variations];
                    newVariations[variationIndex] = currentMainImage;

                    return {
                        ...scene,
                        image: variationToPromoteUrl,
                        variations: newVariations,
                    };
                }
                return scene;
            });
        });
    };

    const handleAnimateScene = async (id: number, sceneImage: string) => {
        if (!isVeoKeySelected) {
            await window.aistudio.openSelectKey();
            setIsVeoKeySelected(true);
        }

        updateSceneStatus(id, 'animating', { error: null });
        setProgress(prev => ({ ...prev, [id]: 0 }));
        const interval = setInterval(() => {
            setProgress(prev => {
                const current = prev[id] || 0;
                if (current >= 98) return prev;
                return { ...prev, [id]: current + 2 };
            });
        }, 1200);

        try {
            const veoAi = new GoogleGenAI({ apiKey: process.env.API_KEY });
            const scene = scenes.find(s => s.id === id);
            const prompt = scene?.prompt || "Animate this image beautifully.";
            const base64Data = sceneImage.split(',')[1];

            let operation = await veoAi.models.generateVideos({
                model: 'veo-3.1-fast-generate-preview',
                prompt: prompt,
                image: { imageBytes: base64Data, mimeType: 'image/png' },
                config: { numberOfVideos: 1, resolution: '720p', aspectRatio },
            });

            while (!operation.done) {
                await new Promise(resolve => setTimeout(resolve, 5000));
                operation = await veoAi.operations.getVideosOperation({ operation });
            }
            
            if (operation.response?.generatedVideos?.[0]?.video?.uri) {
                const downloadLink = operation.response.generatedVideos[0].video.uri;
                const videoResponse = await fetch(`${downloadLink}&key=${process.env.API_KEY}`);
                const videoBlob = await videoResponse.blob();
                const videoUrl = URL.createObjectURL(videoBlob);
                setProgress(prev => ({ ...prev, [id]: 100 }));
                updateSceneStatus(id, 'video-done', { video: videoUrl });
            } else {
                 throw new Error("Video generation failed or returned no URI.");
            }

        } catch (error: any) {
            console.error(`Error animating scene ${id}:`, error);
            let errorMessage = "Video animation failed. Please try again.";
            if (error.message.includes("Requested entity was not found")) {
                errorMessage = "API Key error. Please re-select a valid key from a paid project.";
                setIsVeoKeySelected(false);
            } else if (error instanceof Error) {
                errorMessage = `The animation service reported: "${error.message}"`;
            }
            updateSceneStatus(id, 'error', { error: `Animation Failed: ${errorMessage}` });
        } finally {
            clearInterval(interval);
            setTimeout(() => {
                setProgress(prev => {
                    const newState = { ...prev };
                    delete newState[id];
                    return newState;
                });
            }, 500);
        }
    };

    const handleRetryScene = (scene: Scene) => {
        // Ensure we only retry scenes that have an error
        if (!scene.error) return;
    
        // Determine which step failed based on the error message prefix
        // and re-trigger the corresponding generation function.
        if (scene.error.startsWith('Image Failed')) {
            console.log(`Retrying image generation for scene ${scene.id}...`);
            handleGenerateSceneImage(scene.id, scene.prompt);
        } else if (scene.error.startsWith('JSON Script Failed')) {
            console.log(`Retrying JSON script generation for scene ${scene.id}...`);
            handleGenerateVeoJson(scene.id, scene.prompt);
        } else if (scene.error.startsWith('Animation Failed')) {
            console.log(`Retrying animation for scene ${scene.id}...`);
            // Animation requires an image, handle the case where it might be missing
            if (scene.image) {
                handleAnimateScene(scene.id, scene.image);
            } else {
                // If there's no image, the logical step is to regenerate the image first.
                console.warn(`Cannot retry animation for scene ${scene.id} without an image. Retrying image generation instead.`);
                handleGenerateSceneImage(scene.id, scene.prompt);
            }
        } else {
             // Fallback for unknown error types - attempt to restart the scene flow
             console.warn(`Unknown error type for scene ${scene.id}. Retrying image generation as a fallback.`);
             handleGenerateSceneImage(scene.id, scene.prompt);
        }
    };

    const handleBatchExport = async () => {
        setGlobalLoading(prev => ({...prev, exporting: true}));
        const zip = new JSZip();
        
        if (poster) {
            const response = await fetch(poster.url);
            const blob = await response.blob();
            zip.file("poster.png", blob);
        }

        for (const scene of scenes) {
            if (scene.image) {
                const response = await fetch(scene.image);
                const blob = await response.blob();
                zip.file(`scene_${scene.id + 1}_image.png`, blob);
            }
            if (scene.json) {
                zip.file(`scene_${scene.id + 1}_veo_script.json`, JSON.stringify(scene.json, null, 2));
            }
            if (scene.video) {
                const response = await fetch(scene.video);
                const blob = await response.blob();
                zip.file(`scene_${scene.id + 1}_video.mp4`, blob);
            }
            scene.variations.forEach(async (variationUrl, index) => {
                const response = await fetch(variationUrl);
                const blob = await response.blob();
                zip.file(`scene_${scene.id + 1}_variation_${index + 1}.png`, blob);
            });
        }

        zip.generateAsync({ type: "blob" }).then(function(content: Blob) {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(content);
            link.download = "viral_ai_ad_assets.zip";
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        });

        setGlobalLoading(prev => ({...prev, exporting: false}));
    };
    
    const isExportable = scenes.some(s => s.image || s.video) || poster;
    const canGenerateAllScenes = scenes.some(s => s.prompt && !s.image);
    const allVideosGenerated = scenes.every(s => s.video);

    const filteredScenes = scenes.filter(scene => {
        if (sceneFilter === 'all') return true;
        if (sceneFilter === 'generated') return !!scene.image;
        if (sceneFilter === 'pending') return !!scene.prompt && !scene.image && scene.status !== 'error';
        if (sceneFilter === 'error') return scene.status === 'error';
        return true;
    });

    return (
        <div className="container">
            <header>
                <h1>Viral AI Ads</h1>
                <p className="subtitle">AI-Powered Ad Creation Suite</p>
            </header>

            {/* Step 1: Upload and Concept */}
            {!creativeConcept && (
                <div className="section">
                    <h2>Step 1: Upload Product & Set Style</h2>
                    <input type="file" multiple accept="image/png, image/jpeg" onChange={handleFileChange} disabled={globalLoading.imageProcessing} />
                    {globalLoading.imageProcessing && <div style={{textAlign: 'center', marginTop: '1rem'}}><span className="loader"/> Removing backgrounds...</div>}
                    <div className="grid" style={{marginTop: '1rem'}}>
                       {productImages.map(img => <img key={img.id} src={img.data} alt="Product" style={{aspectRatio: '1/1'}}/>)}
                    </div>
                    <h3 style={{marginTop: '1.5rem', marginBottom: '0.5rem'}}>Aspect Ratio</h3>
                    <div className="aspect-ratio-selector">
                        {['9:16', '1:1', '16:9', '3:4', '4:3'].map(ratio => (
                            <button key={ratio} className={aspectRatio === ratio ? 'selected' : ''} onClick={() => setAspectRatio(ratio)}>
                                {ratio}
                            </button>
                        ))}
                    </div>
                    <button className="btn" style={{marginTop: '1.5rem', width: '100%'}} onClick={handleGenerateConcept} disabled={productImages.length === 0 || globalLoading.concept || globalLoading.imageProcessing}>
                        {globalLoading.concept ? <span className="loader" /> : 'Generate Creative Concept'}
                    </button>
                </div>
            )}
            
            {/* Step 2: Poster Generation */}
            {creativeConcept && !poster && (
                 <div className="section">
                    <h2>Creative Concept</h2>
                    <p>{creativeConcept}</p>
                    <button className="btn" style={{width: '100%'}} onClick={handleGeneratePoster} disabled={globalLoading.poster}>
                        {globalLoading.poster ? <span className="loader" /> : 'Generate Poster'}
                    </button>
                 </div>
            )}

            {/* Step 3: Scenes */}
            {poster && (
                <>
                    <div className="section">
                        <h2>Main Poster</h2>
                        <img src={poster.url} alt="Generated Poster" />
                    </div>
                    <div className="section">
                        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1rem'}}>
                            <h2>Ad Scenes {globalLoading.scenePrompts && <span className="loader" />}</h2>
                            {canGenerateAllScenes && (
                                <button className="btn btn-secondary" onClick={handleGenerateAllSceneImages} disabled={globalLoading.generatingAllImages}>
                                    {globalLoading.generatingAllImages ? <span className="loader" /> : 'Generate All Images'}
                                </button>
                            )}
                        </div>
                        <div className="scene-filter-controls">
                            {['all', 'generated', 'pending', 'error'].map(filter => (
                                <button
                                    key={filter}
                                    className={sceneFilter === filter ? 'selected' : ''}
                                    onClick={() => setSceneFilter(filter)}
                                    title={filterDescriptions[filter as keyof typeof filterDescriptions]}
                                >
                                    {filter}
                                </button>
                            ))}
                        </div>
                        <div className="grid">
                            {filteredScenes.map(scene => (
                                <div className={`card ${scene.status === 'generating-variations' ? 'generating' : ''} ${scene.status === 'error' ? 'error' : ''}`} key={scene.id}>
                                    <div className="card-header">
                                        <h3>Scene {scene.id + 1}</h3>
                                        {scene.status !== 'error' && (
                                            <>
                                                {scene.status === 'video-done' && <span className="status-badge" title={statusDescriptions['video-done']}>✓ Video</span>}
                                                {scene.status !== 'video-done' && ['image-done', 'json-done'].includes(scene.status) && <span className="status-badge" title={statusDescriptions['image-done']}>✓ Image</span>}
                                            </>
                                        )}
                                    </div>
                                    
                                    {scene.status === 'error' ? (
                                        <div className="error-details" title={statusDescriptions['error']}>
                                            <h4>Generation Failed</h4>
                                            <p className="error-full-message">{scene.error}</p>
                                            <button className="btn btn-secondary" onClick={() => handleRetryScene(scene)}>
                                                Retry
                                            </button>
                                        </div>
                                    ) : (
                                        <>
                                            <p>{scene.prompt || "Generating prompt..."}</p>
                                            
                                            <div className="image-container">
                                                {scene.image ? <img src={scene.image} alt={`Scene ${scene.id + 1}`} /> : <div className="image-placeholder">No Image</div>}
                                                {scene.status === 'generating-variations' && (
                                                    <div className="variation-loader-overlay" title={statusDescriptions['generating-variations']}>
                                                        <div className="status-text"><span className="loader"/> Generating Variations...</div>
                                                        {progress[scene.id] !== undefined && (
                                                            <div className="progress-bar-container">
                                                                <div className="progress-bar-fill" style={{ width: `${progress[scene.id]}%` }}></div>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                            
                                            {scene.status === 'generating-image' && (
                                                <div className="status-display" title={statusDescriptions['generating-image']}>
                                                    <div className="status-text"><span className="loader"/> Generating Image...</div>
                                                    {progress[scene.id] !== undefined && (
                                                        <div className="progress-bar-container">
                                                            <div className="progress-bar-fill" style={{ width: `${progress[scene.id]}%` }}></div>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            
                                            {scene.image && !['generating-variations'].includes(scene.status) && (
                                                <button className="btn btn-secondary" style={{marginTop:'0.5rem'}} onClick={() => handleGenerateVariations(scene.id, scene.image as string, scene.prompt)}>
                                                    Generate Variations
                                                </button>
                                            )}
                                            
                                            {scene.variations.length > 0 && (
                                                <div className="variations-grid">
                                                    {scene.variations.map((v, i) => (
                                                        <div className="variation-item" key={i}>
                                                            <img src={v} alt={`Variation ${i + 1}`} />
                                                            <button className="btn btn-tiny" onClick={() => handlePromoteVariation(scene.id, v)}>
                                                                Use this Image
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                            
                                            {!scene.image && scene.prompt && !['generating-image', 'generating-variations'].includes(scene.status) && (
                                                <button className="btn btn-secondary" onClick={() => handleGenerateSceneImage(scene.id, scene.prompt)}>
                                                    Generate Image
                                                </button>
                                            )}

                                            {scene.json && <div className="json-viewer">{JSON.stringify(scene.json, null, 2)}</div>}
                                            {scene.status === 'generating-json' && <div className="status-display" title={statusDescriptions['generating-json']}><span className="loader"/></div>}
                                            
                                            {scene.video ? <video src={scene.video} controls /> : null}
                                            
                                            {scene.status === 'animating' && (
                                                <div className="status-display" title={statusDescriptions['animating']}>
                                                    <div className="status-text"><span className="loader"/> Animating... <small>(can take a minute)</small></div>
                                                    {progress[scene.id] !== undefined && (
                                                        <div className="progress-bar-container">
                                                            <div className="progress-bar-fill" style={{ width: `${progress[scene.id]}%` }}></div>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            {['json-done', 'video-done', 'image-done'].includes(scene.status) && scene.image && (
                                                 <button className="btn" onClick={() => handleAnimateScene(scene.id, scene.image as string)} disabled={scene.status === 'animating'}>
                                                    Animate Image
                                                 </button>
                                            )}
                                            {!isVeoKeySelected && scene.image && <small>Veo requires selecting an API key from a paid project.</small>}
                                        </>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </>
            )}

            {/* Step 4: Export */}
            <div className="section">
                <h2>Export</h2>
                <div className="toggle-switch-container">
                    <label htmlFor="auto-compile-toggle">Activate AI Director</label>
                    <label className="switch">
                        <input
                            id="auto-compile-toggle"
                            type="checkbox"
                            checked={isAgentEnabled}
                            onChange={(e) => {
                                setIsAgentEnabled(e.target.checked);
                                setHasAgentTriggered(false);
                            }}
                        />
                        <span className="slider round"></span>
                    </label>
                </div>
                <p className="small-text">When enabled, the AI will automatically prepare a final ad compilation once all scenes are animated.</p>
                <div style={{display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '1rem'}}>
                    <button className="btn" onClick={handleBatchExport} disabled={!isExportable || globalLoading.exporting}>
                         {globalLoading.exporting ? <span className="loader"/> : 'Batch Export ZIP'}
                    </button>
                    <button className="btn btn-secondary" onClick={triggerAIDirector} disabled={!allVideosGenerated}>
                        Let AI Director Compile
                    </button>
                </div>
            </div>

            {isDirectorModalOpen && (
                <div className="modal-overlay">
                    <div className="modal-content">
                        <button className="modal-close" onClick={() => setIsDirectorModalOpen(false)}>&times;</button>
                        <h2>AI Director's Cut</h2>
                        {globalLoading.adOptions ? (
                            <div className="modal-loader">
                                <span className="loader" />
                                <p>AI is generating creative options...</p>
                            </div>
                        ) : adOptions ? (
                            <div className="modal-options">
                                <h3>Music Style</h3>
                                <div className="option-group">
                                    {adOptions.music.map(style => (
                                        <button key={style} className={`option-btn ${selectedAdOptions.music === style ? 'selected' : ''}`} onClick={() => setSelectedAdOptions(p => ({...p, music: style}))}>
                                            {style}
                                        </button>
                                    ))}
                                </div>
                                <h3>Pacing</h3>
                                <div className="option-group">
                                    {adOptions.pacing.map(pace => (
                                         <button key={pace} className={`option-btn ${selectedAdOptions.pacing === pace ? 'selected' : ''}`} onClick={() => setSelectedAdOptions(p => ({...p, pacing: pace}))}>
                                            {pace}
                                        </button>
                                    ))}
                                </div>
                                <button className="btn" style={{width: '100%', marginTop: '1.5rem'}} onClick={handleFinalCompile}>
                                    Compile Ad
                                </button>
                            </div>
                        ) : (
                           <p>Could not load creative options.</p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(<App />);