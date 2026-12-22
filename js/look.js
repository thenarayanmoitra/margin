// Runs before the first paint, so opening Margin at night never starts with a flash of white.
try { document.documentElement.dataset.look = localStorage.getItem('margin-look') || 'day'; } catch (err) { /* day it is */ }
