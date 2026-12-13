import journal from './meta/_journal.json';
import m0000 from './0000_baseline.sql';
import m0001 from './0001_classy_iron_fist.sql';
import m0002 from './0002_mighty_diamondback.sql';

export default {
	journal,
	migrations: {
		m0000,
		m0001,
		m0002,
	},
};
