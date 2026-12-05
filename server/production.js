// Load production policy before the application module is evaluated.
process.env.NODE_ENV = 'production';
await import('./local.js');
