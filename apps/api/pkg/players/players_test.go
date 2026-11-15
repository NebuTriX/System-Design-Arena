package players

import "testing"

func TestCheckHandle(t *testing.T) {
	for h, ok := range map[string]bool{
		"ana": true, "Ana_99": true, "a_long_handle_twenty": true,
		"ab": false, "a_handle_that_is_too_long": false, "has space": false, "dash-ed": false,
		"émile": false, "Admin": false, "": false,
	} {
		if err := CheckHandle(h); (err == nil) != ok {
			t.Errorf("CheckHandle(%q) = %v, want ok %v", h, err, ok)
		}
	}
}

func TestCollege(t *testing.T) {
	for _, c := range []struct{ in, tidy, slug string }{
		{"IIT Bombay", "IIT Bombay", "iit-bombay"},
		{"  iit   bombay ", "iit bombay", "iit-bombay"},
		{"R.V. College of Engineering", "R.V. College of Engineering", "r-v-college-of-engineering"},
		{"", "", ""},
	} {
		tidy, slug, err := College(c.in)
		if err != nil || tidy != c.tidy || slug != c.slug {
			t.Errorf("College(%q) = %q, %q, %v; want %q, %q", c.in, tidy, slug, err, c.tidy, c.slug)
		}
	}
	if _, _, err := College("!!!"); err == nil {
		t.Error("a college with no letters was accepted")
	}
}

func TestName(t *testing.T) {
	if Name("ana", "web-x1y2z3") != "ana" || Name("", "web-x1y2z3") != "Player y2z3" {
		t.Error("Name does not prefer the handle, or the fallback changed")
	}
}
