/// <reference types="node" />

export interface NativeHostOptions {
    markersV2?: boolean;
    dsd?: readonly string[];
    attributeNameStrategy?: "camelCase" | "none";
    maxOutputBytes?: number;
    maxSteps?: number;
}

export interface NativeProgram {
    /** State is strict UTF-8 JSON in an unshared Buffer; output is independently owned. */
    renderEntryJson(state: Buffer): Buffer;
    renderTemplateJson(state: Buffer): Buffer;
    renderHostJson(name: string, state: Buffer): Buffer;
    renderShadowJson(name: string, state: Buffer): Buffer;
}

export interface NativeHostIdentity {
    readonly source: "package" | "explicit";
    readonly verification: "pending" | "package-and-native" | "constructor-only";
    /** Disclosed only when includeBinaryPath is true. */
    readonly binaryPath?: string;
    /** Sidecar metadata, not a binary fingerprint or matching-symbol identifier. */
    readonly package?: {
        readonly name: string;
        readonly version: string;
        readonly target: string;
        readonly napiVersion: number;
        readonly sourceRevision?: string;
    };
    /** Checked native exports; absent for explicit addons, whose policy is unchanged. */
    readonly native?: {
        readonly version: string;
        readonly napiVersion: number;
        readonly artifactFormat: string;
        readonly artifactSchemas: readonly number[];
    };
}

export interface NativeHostDiagnosticEvent {
    readonly stage: "resolve" | "load" | "verify" | "initialize" | "render";
    readonly status: "start" | "success" | "error";
    readonly operation?: "entry" | "template" | "host" | "shadow";
    /** Absent until resolution succeeds; snapshots never change after emission. */
    readonly identity?: NativeHostIdentity;
}

export interface NativeHostLoadOptions {
    addonPath?: string;
    /**
     * Called synchronously; use a synchronous sink for crash-surviving breadcrumbs.
     * Re-entry is suppressed only during synchronous callbacks for this loaded host.
     * Async continuations run after reset; separate loadNativeHost calls have
     * independent guards, even for the same addon or callback.
     * Keep hooks limited to recording diagnostics, not initiating native operations.
     */
    onDiagnostic?: (event: NativeHostDiagnosticEvent) => void;
    /** Opt into absolute binary paths in identity and diagnostic records. */
    includeBinaryPath?: boolean;
}

export interface NativeProgramConstructor {
    readonly identity: NativeHostIdentity;
    new (artifact: Buffer, options?: NativeHostOptions): NativeProgram;
}

/**
 * Load the exact-version installed native package for this host, or an explicit local
 * addon path. Never downloads or builds. Artifact Buffers must not use SharedArrayBuffer.
 */
export function loadNativeHost(options?: NativeHostLoadOptions): NativeProgramConstructor;
