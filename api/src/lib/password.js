/* 密码哈希：scrypt + 随机盐，格式 scrypt$<saltHex>$<hashHex> */
'use strict';

const crypto = require('crypto');

const KEYLEN = 64;

function hash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(String(password), salt, KEYLEN).toString('hex');
  return 'scrypt$' + salt + '$' + key;
}

function verify(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = parts[1];
  const expect = Buffer.from(parts[2], 'hex');
  let actual;
  try {
    actual = crypto.scryptSync(String(password), salt, KEYLEN);
  } catch (e) {
    return false;
  }
  return expect.length === actual.length && crypto.timingSafeEqual(expect, actual);
}

module.exports = { hash, verify };
