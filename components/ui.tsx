'use client'


/**
 * Small shared parts. Nacvik's look lives in components/kit.tsx and app/globals.css: paper and ink,
 * Archivo tabular numbers, and the agent's magenta only on what is the agent's.
 */

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')
