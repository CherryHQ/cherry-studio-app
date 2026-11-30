/** URL-level checks for public web downloads. The transport owns DNS resolution. */
export function isPublicWebUrl(url: URL): boolean {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    !url.username &&
    !url.password &&
    hostname.includes('.') &&
    !/^[\d.]+$/.test(hostname) &&
    !hostname.includes(':') &&
    !/(?:^|\.)(?:localhost|local|internal)$/.test(hostname)
  );
}
