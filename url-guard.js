// Stops user-supplied and search-result URLs from reaching this machine or the
// local network (router, Unraid web UI and so on).
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const axios = require('axios');

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],       // "this" network
  ['10.0.0.0', 8],      // private
  ['100.64.0.0', 10],   // carrier-grade NAT, also used by Tailscale
  ['127.0.0.0', 8],     // loopback
  ['169.254.0.0', 16],  // link-local
  ['172.16.0.0', 12],   // private
  ['192.0.0.0', 24],    // protocol assignments
  ['192.168.0.0', 16],  // private
  ['198.18.0.0', 15],   // benchmarking
  ['224.0.0.0', 4],     // multicast
  ['240.0.0.0', 4],     // reserved
]) blocked.addSubnet(address, prefix, 'ipv4');

// IPv4-mapped IPv6 addresses are checked against the IPv4 rules automatically
for (const [address, prefix] of [
  ['::', 96],           // unspecified, loopback and IPv4-compatible
  ['64:ff9b::', 96],    // NAT64
  ['fc00::', 7],        // unique local
  ['fe80::', 10],       // link-local
  ['ff00::', 8],        // multicast
]) blocked.addSubnet(address, prefix, 'ipv6');

class BlockedUrlError extends Error {
  constructor(message = 'That address is not allowed. Only public web pages can be fetched.') {
    super(message);
    this.name = 'BlockedUrlError';
    this.code = 'ERR_BLOCKED_URL';
  }
}

// True if the error, or anything that caused it, came from this guard
function isBlockedUrlError(err) {
  for (let e = err, depth = 0; e && depth < 5; e = e.cause, depth++) {
    if (e.code === 'ERR_BLOCKED_URL') return true;
  }
  return false;
}

function isPrivateAddress(address) {
  return blocked.check(address, net.isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

// Checks that need no DNS lookup: the scheme and literal IP addresses
function checkUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new BlockedUrlError('That is not a valid web address.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new BlockedUrlError();
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateAddress(host)) throw new BlockedUrlError();
  return host;
}

// A dns.lookup replacement that refuses names resolving to a private address
function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (addresses.some(a => isPrivateAddress(a.address))) return callback(new BlockedUrlError());
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

async function assertPublicUrl(url) {
  const host = checkUrl(url);
  if (net.isIP(host)) return;
  await new Promise((resolve, reject) => {
    guardedLookup(host, { all: true }, err => (err ? reject(err) : resolve()));
  });
}

// Connections made through these agents are checked at the moment of connecting
const httpAgent = new http.Agent({ lookup: guardedLookup });
const httpsAgent = new https.Agent({ lookup: guardedLookup });

// axios.get limited to public addresses, including after redirects
async function safeGet(url, config = {}) {
  checkUrl(url);
  try {
    return await axios.get(url, {
      ...config,
      httpAgent,
      httpsAgent,
      proxy: false,
      beforeRedirect: options => { checkUrl(options.href); },
    });
  } catch (err) {
    throw isBlockedUrlError(err) ? new BlockedUrlError() : err;
  }
}

module.exports = { assertPublicUrl, safeGet, guardedLookup, isBlockedUrlError, BlockedUrlError };
