import { randomUUID } from 'node:crypto'

// Generated once at build time. Independently built releases get different cache names.
export const dynamic = 'force-static'

export function GET() {
  const release = randomUUID().replaceAll('-', '')
  return new Response('self.IMS_RELEASE="' + release + '";', {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  })
}
