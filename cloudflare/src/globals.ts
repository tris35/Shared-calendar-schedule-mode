// 要比后端程式先载入：后端一启动就会读设定
export const vars: Record<string, string> = {};
// 后端读设定（环境变数）
(globalThis as any).__ENV_GET = (key: string) => vars[key] || undefined;
