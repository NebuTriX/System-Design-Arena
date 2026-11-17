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

func TestClanName(t *testing.T) {
	for in, want := range map[string]string{
		"IIT Bombay": "IIT Bombay", "  Acme   Payments ": "Acme Payments", "R.V. College": "R.V. College",
		"!!!": "", "ab": "", "": "", "a name that is far too long to be a clan name": "",
	} {
		got, err := ClanName(in)
		if (err == nil) != (want != "") || got != want {
			t.Errorf("ClanName(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
}

func TestTag(t *testing.T) {
	for in, want := range map[string]string{
		"iitb": "IITB", " Acme ": "ACME", "X1": "X1", "a": "", "toolong": "", "a-b": "", "": "",
	} {
		got, err := Tag(in)
		if (err == nil) != (want != "") || got != want {
			t.Errorf("Tag(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
}

func TestName(t *testing.T) {
	if Name("ana", "web-x1y2z3") != "ana" || Name("", "web-x1y2z3") != "Player y2z3" {
		t.Error("Name does not prefer the handle, or the fallback changed")
	}
}
