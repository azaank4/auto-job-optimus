'use strict';
// Library entry: the pieces, for use from your own scripts.
module.exports = {
  config: require('./config'), pass: require('./pass'), matcher: require('./answers/matcher'), open: require('./answers/open'),
  questions: require('./answers/questions'), followups: require('./answers/followups'), facts: require('./resume/facts'),
  parse: require('./resume/parse'), sites: require('./sites'), outbox: require('./email/outbox'), llm: require('./llm'),
};
