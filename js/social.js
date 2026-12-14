// Запросы для профиля, портфолио и сообществ. Всё — от имени вошедшего пользователя:
// без аккаунта сообщества недоступны (так безопаснее для подростков).
// Права проверяет база (RLS в supabase/schema.sql, «ВЕРСИЯ 4»), а не этот файл.

import { CONFIG } from '../config.js';
import { userRest, currentUser } from './auth.js';

const AUTHOR = 'author:profiles(nick,avatar_path,avatar_color,mentor_status,mentor_org)';
const POST_FIELDS = 'id,community_id,author_id,body,link_url,pinned,created_at,' + AUTHOR;

export function avatarUrl(path) {
  return path ? CONFIG.supabaseUrl + '/storage/v1/object/public/avatars/' + path : null;
}

function rpc(name, body) {
  return userRest('/rest/v1/rpc/' + name, { method: 'POST', body: body || {} });
}

function uid() {
  const user = currentUser();
  return user ? user.id : null;
}

// ---------- Профиль ----------
let profileCache;   // undefined — ещё не загружали, null — профиля нет

export async function myProfile(force) {
  if (!uid()) return null;
  if (profileCache !== undefined && !force) return profileCache;
  const rows = await userRest('/rest/v1/profiles?user_id=eq.' + uid() + '&select=*');
  profileCache = rows && rows.length ? rows[0] : null;
  return profileCache;
}

export function forgetProfile() {
  profileCache = undefined;
}

export async function saveProfile(data) {
  const existing = await myProfile();
  const rows = existing
    ? await userRest('/rest/v1/profiles?user_id=eq.' + uid(), { method: 'PATCH', prefer: 'return=representation', body: data })
    : await userRest('/rest/v1/profiles', { method: 'POST', prefer: 'return=representation', body: { ...data, user_id: uid() } });
  profileCache = rows[0];
  return profileCache;
}

// Аватар: файл уже уменьшен в браузере до 256×256. Имя — случайное, в папке пользователя.
export async function uploadAvatar(blob) {
  const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
  const path = uid() + '/' + crypto.randomUUID() + '.' + ext;
  await userRest('/storage/v1/object/avatars/' + path, { method: 'POST', raw: blob, contentType: blob.type });
  return path;
}

export function deleteAvatar(path) {
  if (!path) return Promise.resolve();
  return userRest('/storage/v1/object/avatars/' + path, { method: 'DELETE' }).catch(() => {});
}

export function publicProfile(userId) {
  return rpc('public_profile', { p_user: userId });
}

export function syncPortfolio() {
  return rpc('sync_portfolio').catch(() => 0);
}

export function deletePortfolioItem(submissionId) {
  return userRest('/rest/v1/portfolio_items?submission_id=eq.' + submissionId, { method: 'DELETE' });
}

export function requestMentor(org, position) {
  return rpc('request_mentor', { p_org: org, p_position: position });
}

// ---------- Сообщества ----------
export function listCommunities() {
  return rpc('list_communities');
}

export async function getCommunity(id) {
  const rows = await userRest('/rest/v1/communities?id=eq.' + id +
    '&select=*,owner:profiles!communities_owner_id_fkey(nick,avatar_path,avatar_color,mentor_org,mentor_position)');
  return rows && rows.length ? rows[0] : null;
}

export async function isMember(communityId) {
  const rows = await userRest('/rest/v1/community_members?community_id=eq.' + communityId + '&user_id=eq.' + uid() + '&select=user_id');
  return rows.length > 0;
}

export function join(communityId) {
  return userRest('/rest/v1/community_members', { method: 'POST', prefer: 'return=minimal', body: { community_id: communityId, user_id: uid() } });
}

export function leave(communityId) {
  return userRest('/rest/v1/community_members?community_id=eq.' + communityId + '&user_id=eq.' + uid(), { method: 'DELETE' });
}

export async function createCommunity(data) {
  const rows = await userRest('/rest/v1/communities', { method: 'POST', prefer: 'return=representation', body: { ...data, kind: 'mentor', owner_id: uid() } });
  await join(rows[0].id);
  return rows[0];
}

export function deleteCommunity(id) {
  return userRest('/rest/v1/communities?id=eq.' + id, { method: 'DELETE' });
}

// Сообщения: before — для «показать раньше», after — для новых (опрос раз в несколько секунд).
export function loadPosts(communityId, { before, after, limit } = {}) {
  let path = '/rest/v1/posts?community_id=eq.' + communityId + '&select=' + POST_FIELDS + '&pinned=eq.false';
  if (before) path += '&created_at=lt.' + encodeURIComponent(before);
  if (after) path += '&created_at=gt.' + encodeURIComponent(after);
  path += '&order=created_at.desc&limit=' + (limit || 30);
  return userRest(path);
}

export function loadPinned(communityId) {
  return userRest('/rest/v1/posts?community_id=eq.' + communityId + '&pinned=eq.true&select=' + POST_FIELDS + '&order=created_at.desc');
}

export async function sendPost(communityId, body, linkUrl) {
  const rows = await userRest('/rest/v1/posts?select=' + POST_FIELDS, {
    method: 'POST', prefer: 'return=representation',
    body: { community_id: communityId, author_id: uid(), body, link_url: linkUrl || null }
  });
  return rows[0];
}

export function deletePost(id) {
  return userRest('/rest/v1/posts?id=eq.' + id, { method: 'DELETE' });
}

export function togglePin(id) {
  return rpc('toggle_pin', { p_post: id });
}

export function reportPost(id, reason) {
  return userRest('/rest/v1/post_reports', { method: 'POST', prefer: 'return=minimal,resolution=ignore-duplicates', body: { post_id: id, reporter_id: uid(), reason } });
}
