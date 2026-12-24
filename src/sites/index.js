'use strict';
// The site registry. Add a site: a module with { name, host, applies, experimental, loginUrl, pass(session, ctx) } (see linkedin.js).
const SITES = { linkedin: require('./linkedin'), naukri: require('./naukri'), indeed: require('./indeed'), hirist: require('./hirist'), foundit: require('./foundit') };
module.exports = { SITES, get: n => SITES[n] || null, names: () => Object.keys(SITES) };
