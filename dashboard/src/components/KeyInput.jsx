import React, { useState, useEffect } from 'react';
import { Key, Eye, EyeOff, Check } from 'lucide-react';

export default function KeyInput({ onKeySet, savedKey }) {
    const [key, setKey] = useState(savedKey || '');
    const [isVisible, setIsVisible] = useState(false);
    const [isSaved, setIsSaved] = useState(!!savedKey);

    useEffect(() => {
        if (savedKey) setKey(savedKey);
    }, [savedKey]);

    const handleSave = () => {
        if (key.trim().length > 0) {
            onKeySet(key);
            setIsSaved(true);
        }
    };

    return (
        <div className="card rounded-[12px] p-5 sm:p-6 mb-6 animate-fade">
            <div className="flex items-center gap-3 mb-4">
                <div className="w-8 h-8 rounded-[8px] bg-[#18181b] border border-white/[0.08] flex items-center justify-center text-[#a1a1aa] shrink-0">
                    <Key size={16} strokeWidth={1.5} />
                </div>
                <h2 className="text-base font-medium text-[#ededed]">Gemini API key</h2>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative sm:flex-1">
                    <input
                        type={isVisible ? "text" : "password"}
                        value={key}
                        onChange={(e) => {
                            setKey(e.target.value);
                            setIsSaved(false);
                        }}
                        placeholder="AIzaSy..."
                        className="input-field rounded-[8px] pr-11 font-mono"
                    />
                    <button
                        type="button"
                        onClick={() => setIsVisible(!isVisible)}
                        aria-label={isVisible ? 'Hide API key' : 'Show API key'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-[6px] text-[#9898a1] hover:text-[#ededed] transition-[color] duration-150"
                    >
                        {isVisible ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
                    </button>
                </div>
                <button
                    type="button"
                    onClick={handleSave}
                    disabled={!key || isSaved}
                    className={isSaved
                        ? 'h-10 px-4 rounded-[8px] border border-white/[0.12] bg-[#18181b] text-xs font-medium text-[#4cc38a] inline-flex items-center justify-center gap-1.5 cursor-default shrink-0'
                        : 'btn-primary rounded-[8px] h-10 px-4 text-xs shrink-0'}
                >
                    {isSaved ? <><Check size={16} strokeWidth={1.5} /> Saved</> : 'Save key'}
                </button>
            </div>
            <p className="mt-3 text-xs text-[#9898a1] leading-relaxed">
                Stored locally in this browser.{' '}
                <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#ededed] hover:underline underline-offset-2"
                >
                    Get a free Gemini API key
                </a>
            </p>
        </div>
    );
}
