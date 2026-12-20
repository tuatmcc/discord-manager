import journal from './meta/_journal.json';
import m0000 from './0000_baseline.sql';
import m0001 from './0001_flawless_silver_surfer.sql';
import m0002 from './0002_fearless_korvac.sql';
import m0003 from './0003_spotty_sentinel.sql';
import m0004 from './0004_spicy_payback.sql';
import m0005 from './0005_rich_galactus.sql';
import m0006 from './0006_damp_dark_phoenix.sql';

export default {
	journal,
	migrations: {
		m0000,
		m0001,
		m0002,
		m0003,
		m0004,
		m0005,
		m0006,
	},
};
