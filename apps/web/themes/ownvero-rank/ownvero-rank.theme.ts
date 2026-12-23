// The Ownvero Rank theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in ownvero-rank.settings.json and the generated ownvero-rank.settings.ts;
// change them with `astryx experimental theme editor set ownvero-rank ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {ownveroRankSettings} from './ownvero-rank.settings';

export const ownveroRankTheme = defineTheme({
  extends: ownveroRankSettings,
  name: 'ownvero-rank',
  // Light and dark are independent surfaces. Keep chart marks distinguishable
  // from navigation tint and retain visible focus on both canvases.
  tokens: {
    '--color-background-body': ['#f4f5f1', '#121614'],
    '--color-background-surface': ['#fdfdfb', '#161b19'],
    '--color-background-card': ['#ffffff', '#1c2320'],
    '--color-background-muted': ['#eff2ed', '#202823'],
    '--color-background-popover': ['#ffffff', '#222b27'],
    '--color-text-primary': ['#18241f', '#f2f5f1'],
    '--color-text-secondary': ['#415049', '#b8c5be'],
    '--color-icon-primary': ['#20302a', '#e5eee8'],
    '--color-icon-secondary': ['#55685d', '#b8c5be'],
    '--color-border': ['#dfe5df', '#334039'],
    '--color-border-emphasized': ['#c1ccc5', '#54685e'],
    '--color-accent-muted': ['#d9f2e5', '#163f30'],
    '--color-text-accent': ['#00643e', '#65e1aa'],
    '--color-icon-accent': ['#007146', '#65e1aa'],
    '--color-on-info-muted': ['#11487c', '#acdaff'],
    '--color-on-warning-muted': ['#61440c', '#ffd888'],
    '--color-on-success-muted': ['#115624', '#93eead'],
    '--color-on-error-muted': ['#85202f', '#ffb5bc'],
    '--radius-element': '0.4rem',
    '--radius-container': '0.65rem',
    '--radius-page': '0rem',
  },
  components: {
    'side-nav-item': {
      selected: {backgroundColor: 'var(--color-accent-muted)', color: 'var(--color-text-accent)', fontWeight: '600'},
    },
    'app-shell-header': {base: {borderBottom: '0.0625rem solid var(--color-border)'}},
    'side-nav': {base: {borderInlineEnd: '0.0625rem solid var(--color-border)'}},
  },
});
