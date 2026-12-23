import { expect, it } from "vitest";
import { isAllowedUrl, isPublicAddress, literalAddress } from "./address.ts";

it.each([
  "0.0.0.0",
  "0.1.2.3",
  "10.0.0.1",
  "100.64.0.1",
  "100.100.100.200",
  "127.0.0.1",
  "127.255.255.254",
  "169.254.169.254",
  "172.16.0.1",
  "172.31.255.255",
  "192.0.0.1",
  "192.0.2.1",
  "192.168.0.1",
  "198.18.0.1",
  "198.51.100.1",
  "203.0.113.1",
  "224.0.0.1",
  "240.0.0.1",
  "255.255.255.255",
  "::",
  "::1",
  "::127.0.0.1",
  "::8.8.8.8",
  "::ffff:127.0.0.1",
  "::ffff:a9fe:a9fe",
  "::ffff:0:127.0.0.1",
  "64:ff9b::7f00:1",
  "64:ff9b::8.8.8.8",
  "64:ff9b:1::1",
  "100::1",
  "2001::1",
  "2001:db8::1",
  "2002:7f00:1::",
  "3fff::1",
  "4000::1",
  "5f00::1",
  "fc00::1",
  "fd00::1",
  "fd00:ec2::254",
  "fe80::1",
  "fe80::1%eth0",
  "2606:4700::1111%eth0",
  "fec0::1",
  "ff02::1",
  // Not plain addresses, so nothing here says what the connector would make of them.
  "",
  "localhost",
  "2130706433",
  "0x7f.1",
  "010.8.8.8",
  "8.8.8.8 ",
])("refuses %j", (address) => {
  expect(isPublicAddress(address)).toBe(false);
});

it.each(["8.8.8.8", "93.184.216.34", "172.32.0.1", "::ffff:8.8.8.8", "2606:4700:4700::1111"])(
  "lets %s through",
  (address) => {
    expect(isPublicAddress(address)).toBe(true);
  },
);

it.each([
  ["http://2130706433/", "127.0.0.1"],
  ["http://0x7f000001/", "127.0.0.1"],
  ["http://0x7f.1/", "127.0.0.1"],
  ["http://0177.0.0.1/", "127.0.0.1"],
  ["http://127.1/", "127.0.0.1"],
  ["http://127.0.0.1./", "127.0.0.1"],
  ["http://１２７.0.0.1/", "127.0.0.1"],
  ["http://[::ffff:127.0.0.1]/", "::ffff:7f00:1"],
  ["http://127.0.0.1.nip.io/", null],
])("reads the address in %s", (url, address) => {
  expect(literalAddress(new URL(url))).toBe(address);
});

it("takes only ordinary web addresses", () => {
  const allowed = (url: string, httpsOnly = false) =>
    isAllowedUrl(new URL(url), { httpsOnly, ownHosts: ["usuals.example"] });
  expect(["http://a.example/", "https://a.example:443/x?y", "http://8.8.8.8/"].every((url) => allowed(url))).toBe(true);
  expect(allowed("https://a.example/", true)).toBe(true);
  expect(allowed("http://a.example/", true)).toBe(false);
  const refused = [
    "ftp://a.example/",
    "file:///etc/passwd",
    "data:text/html,x",
    "http://a.example:8080/",
    "http://a.example:443/",
    "https://a.example:80/",
    "http://user@a.example/",
    "http://:secret@a.example/",
    "http://localhost/",
    "http://LOCALHOST./",
    "http://app.localhost/",
    "http://metadata/",
    "https://usuals.example/app",
    "https://usuals.example./app",
    `https://a.example/${"x".repeat(2048)}`,
  ];
  expect(refused.filter((url) => allowed(url))).toEqual([]);
});
