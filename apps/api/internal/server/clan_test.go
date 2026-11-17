package server

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func (e *env) createClan(t *testing.T, player, name, tag string, open bool) *arenav1.Clan {
	t.Helper()
	res, err := e.clans.CreateClan(context.Background(), as(&arenav1.CreateClanRequest{
		Name: name, Tag: tag, Type: arenav1.ClanType_CLAN_TYPE_OFFICE, Open: open,
	}, player))
	if err != nil {
		t.Fatalf("create %s: %v", name, err)
	}
	return res.Msg.GetClan()
}

func (e *env) joinClan(t *testing.T, player, clanID, code string) *arenav1.Me {
	t.Helper()
	res, err := e.clans.JoinClan(context.Background(), as(&arenav1.JoinClanRequest{ClanId: clanID, InviteCode: code}, player))
	if err != nil {
		t.Fatalf("join: %v", err)
	}
	return res.Msg.GetMe()
}

func TestCreateClan(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	create := func(player, name, tag string, ct arenav1.ClanType) error {
		_, err := e.clans.CreateClan(ctx, as(&arenav1.CreateClanRequest{Name: name, Tag: tag, Type: ct}, player))
		return err
	}
	if err := create("p1", "Acme", "ACME", arenav1.ClanType_CLAN_TYPE_OFFICE); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("without a handle: %v", err)
	}
	e.claim(t, "p1", "ana")
	e.claim(t, "p2", "bob")
	for _, bad := range []struct{ name, tag string }{{"Ac", "ACME"}, {"Acme", "A"}, {"Acme", "AC-ME"}} {
		if err := create("p1", bad.name, bad.tag, arenav1.ClanType_CLAN_TYPE_OFFICE); code(err) != connect.CodeInvalidArgument {
			t.Fatalf("bad name or tag %v: %v", bad, err)
		}
	}
	if err := create("p1", "Acme", "ACME", arenav1.ClanType_CLAN_TYPE_UNSPECIFIED); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("no type: %v", err)
	}
	res, err := e.clans.CreateClan(ctx, as(&arenav1.CreateClanRequest{Name: "  Acme   Corp ", Tag: "acme", Type: arenav1.ClanType_CLAN_TYPE_OFFICE}, "p1"))
	if err != nil {
		t.Fatal(err)
	}
	c := res.Msg.GetClan()
	if c.GetRef().GetName() != "Acme Corp" || c.GetRef().GetTag() != "ACME" || c.GetMembers() != 1 || c.GetOwner().GetHandle() != "ana" || len(res.Msg.GetInviteCode()) != 8 {
		t.Fatalf("created = %v, code %q", c, res.Msg.GetInviteCode())
	}
	if err := create("p2", "Other", "ACME", arenav1.ClanType_CLAN_TYPE_SCHOOL); code(err) != connect.CodeAlreadyExists {
		t.Fatalf("taken tag: %v", err)
	}
	if err := create("p2", "acme corp", "AC2", arenav1.ClanType_CLAN_TYPE_SCHOOL); code(err) != connect.CodeAlreadyExists {
		t.Fatalf("taken name: %v", err)
	}
	if err := create("p1", "Second", "SEC", arenav1.ClanType_CLAN_TYPE_SCHOOL); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a second clan: %v", err)
	}
	if me, _ := e.profile.GetMe(ctx, as(&arenav1.GetMeRequest{}, "p1")); me.Msg.GetMe().GetPlayer().GetClan().GetTag() != "ACME" {
		t.Fatalf("me = %v", me.Msg.GetMe())
	}
}

func TestInviteOnlyClan(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	e.claim(t, "p1", "ana")
	e.claim(t, "p2", "bob")
	e.claim(t, "p3", "cyd")
	c := e.createClan(t, "p1", "Acme", "ACME", false)
	id := c.GetRef().GetId()

	view, err := e.clans.GetClan(ctx, as(&arenav1.GetClanRequest{Clan: "acme"}, "p1"))
	if err != nil || !view.Msg.GetMember() || view.Msg.GetInviteCode() == "" {
		t.Fatalf("owner's view = %v %v", view, err)
	}
	code1 := view.Msg.GetInviteCode()
	if other, _ := e.clans.GetClan(ctx, as(&arenav1.GetClanRequest{Clan: id}, "p2")); other.Msg.GetInviteCode() != "" || other.Msg.GetMember() {
		t.Fatalf("an outsider sees the code: %v", other.Msg)
	}
	if _, err := e.clans.JoinClan(ctx, as(&arenav1.JoinClanRequest{ClanId: id, InviteCode: "WRONG"}, "p2")); code(err) != connect.CodePermissionDenied {
		t.Fatalf("wrong code: %v", err)
	}
	if me := e.joinClan(t, "p2", id, code1); me.GetPlayer().GetClan().GetId() != id {
		t.Fatalf("bob's clan = %v", me.GetPlayer().GetClan())
	}
	// Rotating the code stops the old one working.
	rot, err := e.clans.RotateInviteCode(ctx, as(&arenav1.RotateInviteCodeRequest{ClanId: id}, "p1"))
	if err != nil || rot.Msg.GetInviteCode() == code1 {
		t.Fatalf("rotate = %v %v", rot, err)
	}
	if _, err := e.clans.JoinClan(ctx, as(&arenav1.JoinClanRequest{ClanId: id, InviteCode: code1}, "p3")); code(err) != connect.CodePermissionDenied {
		t.Fatalf("old code: %v", err)
	}
	if _, err := e.clans.RotateInviteCode(ctx, as(&arenav1.RotateInviteCodeRequest{ClanId: id}, "p2")); code(err) != connect.CodePermissionDenied {
		t.Fatalf("a member rotating: %v", err)
	}
	e.joinClan(t, "p3", id, rot.Msg.GetInviteCode())

	// Only the owner removes members, and not themselves.
	if _, err := e.clans.RemoveMember(ctx, as(&arenav1.RemoveMemberRequest{ClanId: id, Handle: "cyd"}, "p2")); code(err) != connect.CodePermissionDenied {
		t.Fatalf("a member removing: %v", err)
	}
	if _, err := e.clans.RemoveMember(ctx, as(&arenav1.RemoveMemberRequest{ClanId: id, Handle: "ana"}, "p1")); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("owner removing themselves: %v", err)
	}
	if _, err := e.clans.RemoveMember(ctx, as(&arenav1.RemoveMemberRequest{ClanId: id, Handle: "cyd"}, "p1")); err != nil {
		t.Fatal(err)
	}
	if _, err := e.clans.RemoveMember(ctx, as(&arenav1.RemoveMemberRequest{ClanId: id, Handle: "cyd"}, "p1")); code(err) != connect.CodeNotFound {
		t.Fatalf("removing a non-member: %v", err)
	}

	// The owner leaves: bob, next to join, owns it now and can open it up.
	left, err := e.clans.LeaveClan(ctx, as(&arenav1.LeaveClanRequest{}, "p1"))
	if err != nil || left.Msg.GetMe().GetPlayer().GetClan() != nil {
		t.Fatalf("leave = %v %v", left, err)
	}
	up, err := e.clans.UpdateClan(ctx, as(&arenav1.UpdateClanRequest{ClanId: id, Name: "Acme Labs", Type: arenav1.ClanType_CLAN_TYPE_COMMUNITY, Open: true}, "p2"))
	if err != nil || up.Msg.GetClan().GetOwner().GetHandle() != "bob" || up.Msg.GetClan().GetRef().GetName() != "Acme Labs" || !up.Msg.GetClan().GetOpen() {
		t.Fatalf("update by the new owner = %v %v", up, err)
	}
	// Open now: no code needed.
	e.joinClan(t, "p3", id, "")
	found, err := e.clans.SearchClans(ctx, as(&arenav1.SearchClansRequest{Query: "labs", Type: arenav1.ClanType_CLAN_TYPE_COMMUNITY}, "p9"))
	if err != nil || len(found.Msg.GetClans()) != 1 || found.Msg.GetClans()[0].GetMembers() != 2 {
		t.Fatalf("search = %v %v", found, err)
	}
}
