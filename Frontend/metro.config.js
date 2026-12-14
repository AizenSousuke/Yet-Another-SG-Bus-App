// Learn more https://docs.expo.io/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// G12: app/classes/Enums.ts re-exports Direction from the neutral repo-root
// shared/ schemas. Metro only transforms files under watchFolders (default:
// this Frontend/ root), so without this the bundle fails with "Unable to
// resolve module ../../../shared/schemas/direction" (verified with
// `npx expo export --platform android`, 2026-12-13). The repo root is
// watched (single entry, Expo monorepo-style): a narrower
// [Frontend/, shared/] list broke Metro's crawl of Expo's own generated
// .expo polyfill ("SHA-1 ... is not computed", verified 2026-12-13), and
// Expo's default watchFolders is [] -- so mirror the documented monorepo
// shape instead of augmenting the default.
config.watchFolders = [path.resolve(__dirname, '..')];

// The repo-root watch above must not crawl the Backend tree (its
// node_modules alone dwarfs the app and slows every Metro start /
// file-change). The app never imports from Backend/ — the only
// out-of-Frontend import is shared/schemas/direction (zod-free) — so
// block that whole tree from Metro's crawler/resolver.
config.resolver.blockList = [/[/\\]Backend[/\\]/];

module.exports = config;

// const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

// /**
//  * Metro configuration
//  * https://reactnative.dev/docs/metro
//  *
//  * @type {import('metro-config').MetroConfig}
//  */
// const config = {};

// module.exports = mergeConfig(getDefaultConfig(__dirname), config);