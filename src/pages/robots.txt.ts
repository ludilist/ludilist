import type { APIRoute } from 'astro';
import { cachePage } from '../lib/cache';
import { robotsTxt } from '../lib/seo';

export const GET: APIRoute = ({ site, cache }) => {
  cachePage(cache);
  return new Response(robotsTxt(site!), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
