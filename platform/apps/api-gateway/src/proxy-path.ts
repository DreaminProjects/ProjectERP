export function rewriteServicePath(service: string, path: string): string {
  return `/${service}${path.startsWith('/') ? path : `/${path}`}`;
}
