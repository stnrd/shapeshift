// Types for the prototype's phone-side modules (spikes/runtime-proto/src), which Metro maps to
// `@shapeshift/proto/<name>` (see metro.config.js). Only what the Studio uses is typed.

declare module '@shapeshift/proto/data' {
  export interface DataBackend {
    load(): Record<string, string> | Promise<Record<string, string>>;
    save(key: string, raw: string): void | Promise<void>;
    remove(key: string): void | Promise<void>;
  }
  export const NEWER_DATA: string;
}

declare module '@shapeshift/proto/runtime' {
  import type { ComponentType, ReactNode } from 'react';
  import type { DataBackend } from '@shapeshift/proto/data';

  export interface LoaderEvent {
    type: string;
    name?: string;
    hash?: string;
    error?: string;
    [k: string]: unknown;
  }
  export interface Loader {
    current: Map<string, { hash: string }>;
    events: LoaderEvent[];
    onEvent: ((e: LoaderEvent) => void) | null;
  }
  export interface Runtime {
    loader: Loader;
    Slot: ComponentType<{ name: string; fallback?: ReactNode }>;
    data: { ready: Promise<void> };
  }
  export function createRuntime(o: {
    React: unknown;
    cordis: unknown;
    modules: Record<string, unknown>;
    storage?: DataBackend;
  }): Runtime;
}

declare module '@shapeshift/proto/device' {
  import type { Loader } from '@shapeshift/proto/runtime';

  export type LinkState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'rejected';
  export interface DeviceStatus {
    state: LinkState;
    rejected: { reason: string; [k: string]: unknown } | null;
    codeReceived: number;
    codeRejected: number;
    attempts: number;
  }
  export interface ChatEvent {
    t: 'chat';
    seq?: number;
    type: 'user' | 'text' | 'tool' | 'status' | 'turn-end' | 'rolled-back' | 'error';
    turn?: number;
    text?: string;
    delta?: string;
    name?: string;
    path?: string;
    phase?: string;
    detail?: string;
    message?: string;
    outcome?: string;
    errors?: Record<string, string[]>;
    held?: string[];
    fixes?: number;
    [k: string]: unknown;
  }
  export interface DeviceStore {
    get(key: string): Promise<string | null | undefined>;
    set(key: string, value: string): Promise<void>;
  }
  export interface DeviceClient {
    status: DeviceStatus;
    readonly paired: boolean;
    boot(): Promise<string[]>;
    connect(url?: string, token?: string): void;
    wake(): void;
    close(): void;
    chat(text: string): void;
    undo(): void;
  }
  export function createDeviceClient(o: {
    loader: Loader;
    connect: (url: string) => WebSocket;
    store: DeviceStore;
    fingerprint: Record<string, string>;
    deviceId: string;
    url?: string;
    pairToken?: string;
    healthMs?: number;
    deadMs?: number;
    log?: (msg: string) => void;
    onChat?: (msg: ChatEvent) => void;
    onStatus?: (status: DeviceStatus) => void;
  }): DeviceClient;
}
