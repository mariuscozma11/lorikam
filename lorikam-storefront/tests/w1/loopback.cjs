"use strict"

const net = require("node:net")
const dns = require("node:dns")
const fs = require("node:fs")

const permitted = new Set(["127.0.0.1", "::1", "localhost", "::ffff:127.0.0.1"])
function check(host) {
  if (permitted.has(host)) return
  const reason = "W1 denied non-loopback network connection"
  if (process.env.W1_DENIED_FILE) fs.appendFileSync(process.env.W1_DENIED_FILE, reason + "\n")
  throw new Error(reason)
}

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (options && typeof options === "object") {
    if (!options.path) check(options.host ?? "localhost")
  } else if (typeof options === "number") {
    check(typeof args[1] === "string" ? args[1] : "localhost")
  }
  return connect.apply(this, args)
}

const lookup = dns.lookup
dns.lookup = function (host, ...args) {
  check(host)
  return lookup.call(this, host, ...args)
}
const lookupAsync = dns.promises.lookup
dns.promises.lookup = function (host, ...args) {
  check(host)
  return lookupAsync.call(this, host, ...args)
}
