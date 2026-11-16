package server

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func (e *env) claim(t *testing.T, player, handle, college string) *arenav1.Me {
	t.Helper()
	res, err := e.profile.UpdateProfile(context.Background(), as(&arenav1.UpdateProfileRequest{Handle: handle, College: college}, player))
	if err != nil {
		t.Fatalf("claim %s: %v", handle, err)
	}
	return res.Msg.GetMe()
}

// playRated plays one rated Quick Build match for the player with a strong
// design and settles it.
func (e *env) playRated(t *testing.T, player string) *arenav1.Submission {
	t.Helper()
	m := e.createMatchFor(t, player, arenav1.Format_FORMAT_QUICK_BUILD)
	sub := e.submitAs(t, player, m.GetId(), goodDesign())
	e.drain(t)
	return sub
}

func (e *env) board(t *testing.T, player string, b arenav1.Board) *arenav1.GetLeaderboardResponse {
	t.Helper()
	res, err := e.profile.GetLeaderboard(context.Background(), as(&arenav1.GetLeaderboardRequest{Format: arenav1.Format_FORMAT_QUICK_BUILD, Board: b}, player))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func handles(es []*arenav1.LeaderboardEntry) []string {
	out := make([]string, len(es))
	for i, e := range es {
		out[i] = e.GetPlayer().GetHandle()
	}
	return out
}

func TestClaimHandleAndCollege(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	if _, err := e.profile.UpdateProfile(ctx, as(&arenav1.UpdateProfileRequest{Handle: "a b"}, "p1")); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("bad handle: %v", err)
	}
	me := e.claim(t, "p1", "ana", "IIT Bombay")
	if me.GetPlayer().GetHandle() != "ana" || me.GetPlayer().GetCollege().GetSlug() != "iit-bombay" || len(me.GetRatings()) != 2 {
		t.Fatalf("me = %v", me)
	}
	if _, err := e.profile.UpdateProfile(ctx, as(&arenav1.UpdateProfileRequest{Handle: "ANA"}, "p2")); code(err) != connect.CodeAlreadyExists {
		t.Fatalf("taken handle: %v", err)
	}
	// The same words are the same college, named as it was first typed.
	if bob := e.claim(t, "p2", "bob", "  iit   bombay"); bob.GetPlayer().GetCollege().GetName() != "IIT Bombay" {
		t.Fatalf("bob's college = %v", bob.GetPlayer().GetCollege())
	}
	cs, err := e.profile.SearchColleges(ctx, as(&arenav1.SearchCollegesRequest{Query: "bom"}, "p3"))
	if err != nil {
		t.Fatal(err)
	}
	if c := cs.Msg.GetColleges(); len(c) != 1 || c[0].GetName() != "IIT Bombay" || c[0].GetPlayers() != 2 {
		t.Fatalf("colleges = %v", c)
	}
	// Renaming keeps the player; their old handle is free again.
	e.claim(t, "p1", "ana_k", "")
	e.claim(t, "p3", "ana", "")
	got, err := e.profile.GetMe(ctx, as(&arenav1.GetMeRequest{}, "p1"))
	if err != nil || got.Msg.GetMe().GetPlayer().GetHandle() != "ana_k" || got.Msg.GetMe().GetPlayer().GetCollege() != nil {
		t.Fatalf("after renaming: %v %v", got.Msg, err)
	}
}

func TestLeaderboardsFollowRatedGames(t *testing.T) {
	e := newEnv(t)
	e.claim(t, "p1", "ana", "IIT Bombay")
	e.claim(t, "p2", "bob", "NIT Trichy")
	sub := e.playRated(t, "p1")
	e.playRated(t, "p2")
	e.playRated(t, "p2")

	global := e.board(t, "p1", arenav1.Board_BOARD_GLOBAL)
	if global.GetTotal() != 2 || len(global.GetEntries()) != 2 || global.GetMe().GetPlayer().GetHandle() != "ana" {
		t.Fatalf("global board = %v", global)
	}
	for _, en := range global.GetEntries() {
		if en.GetGames() == 0 || en.GetRank() < 1 {
			t.Fatalf("entry without games or rank: %v", en)
		}
	}
	college := e.board(t, "p1", arenav1.Board_BOARD_COLLEGE)
	if got := handles(college.GetEntries()); len(got) != 1 || got[0] != "ana" || college.GetCollege().GetName() != "IIT Bombay" {
		t.Fatalf("college board = %v", college)
	}
	// A player with no college sees an empty college board, not an error.
	if none := e.board(t, "p9", arenav1.Board_BOARD_COLLEGE); len(none.GetEntries()) != 0 || none.GetCollege() != nil {
		t.Fatalf("no-college board = %v", none)
	}
	// Changing college moves the player's entry.
	e.claim(t, "p1", "ana", "NIT Trichy")
	if moved := e.board(t, "p1", arenav1.Board_BOARD_COLLEGE); moved.GetTotal() != 2 {
		t.Fatalf("after moving college: %v", moved)
	}
	// The ghost recorded from ana's game carries her handle.
	if g, err := e.store.GetGhost(context.Background(), "gst_"+sub.GetId()); err != nil || g.Name != "ana" {
		t.Fatalf("ghost = %+v, %v", g, err)
	}
}

func TestFriendRequests(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	send := func(from, to string) arenav1.FriendState {
		t.Helper()
		res, err := e.profile.SendFriendRequest(ctx, as(&arenav1.SendFriendRequestRequest{Handle: to}, from))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.GetState()
	}
	if _, err := e.profile.SendFriendRequest(ctx, as(&arenav1.SendFriendRequestRequest{Handle: "bob"}, "p1")); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("request without a handle: %v", err)
	}
	e.claim(t, "p1", "ana", "")
	e.claim(t, "p2", "bob", "")
	e.claim(t, "p3", "cyd", "")
	if _, err := e.profile.SendFriendRequest(ctx, as(&arenav1.SendFriendRequestRequest{Handle: "ana"}, "p1")); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("befriending yourself: %v", err)
	}
	if s := send("p1", "bob"); s != arenav1.FriendState_FRIEND_STATE_REQUEST_SENT {
		t.Fatalf("send = %v", s)
	}
	if me, _ := e.profile.GetMe(ctx, as(&arenav1.GetMeRequest{}, "p2")); me.Msg.GetMe().GetIncomingRequests() != 1 {
		t.Fatalf("bo's incoming = %v", me.Msg.GetMe())
	}
	ans, err := e.profile.AnswerFriendRequest(ctx, as(&arenav1.AnswerFriendRequestRequest{Handle: "ana", Accept: true}, "p2"))
	if err != nil || ans.Msg.GetState() != arenav1.FriendState_FRIEND_STATE_FRIENDS {
		t.Fatalf("accept: %v %v", ans, err)
	}
	if _, err := e.profile.AnswerFriendRequest(ctx, as(&arenav1.AnswerFriendRequestRequest{Handle: "ana", Accept: true}, "p2")); code(err) != connect.CodeNotFound {
		t.Fatalf("answering twice: %v", err)
	}
	// Asking someone who already asked you makes you friends at once.
	send("p3", "ana")
	if s := send("p1", "cyd"); s != arenav1.FriendState_FRIEND_STATE_FRIENDS {
		t.Fatalf("crossing requests = %v", s)
	}
	list, err := e.profile.ListFriends(ctx, as(&arenav1.ListFriendsRequest{}, "p1"))
	if err != nil || len(list.Msg.GetFriends()) != 2 || len(list.Msg.GetIncoming())+len(list.Msg.GetOutgoing()) != 0 {
		t.Fatalf("ana's friends = %v %v", list.Msg, err)
	}

	// The friends board ranks the caller and friends who have played.
	e.playRated(t, "p1")
	e.playRated(t, "p2")
	if fb := e.board(t, "p1", arenav1.Board_BOARD_FRIENDS); fb.GetTotal() != 2 || fb.GetMe() == nil {
		t.Fatalf("friends board = %v", fb)
	}
	if fb := e.board(t, "p3", arenav1.Board_BOARD_FRIENDS); fb.GetTotal() != 1 || fb.GetMe() != nil {
		t.Fatalf("cy, who has not played, sees ana only: %v", fb)
	}

	if _, err := e.profile.RemoveFriend(ctx, as(&arenav1.RemoveFriendRequest{Handle: "bob"}, "p1")); err != nil {
		t.Fatal(err)
	}
	prof, err := e.profile.GetProfile(ctx, as(&arenav1.GetProfileRequest{Handle: "bob"}, "p1"))
	if err != nil || prof.Msg.GetProfile().GetFriend() != arenav1.FriendState_FRIEND_STATE_NONE {
		t.Fatalf("after unfriending: %v %v", prof, err)
	}
}

func TestProfile(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	e.claim(t, "p1", "ana", "IIT Bombay")
	sub := e.playRated(t, "p1")
	day, p := e.today(t)
	e.openDaily(t, "p1")
	e.diagnose(t, "p1", day.Date, p.Answer.Part, 0)

	res, err := e.profile.GetProfile(ctx, as(&arenav1.GetProfileRequest{Handle: "ANA"}, "p1"))
	if err != nil {
		t.Fatal(err)
	}
	prof := res.Msg.GetProfile()
	switch {
	case prof.GetPlayer().GetHandle() != "ana" || prof.GetFriend() != arenav1.FriendState_FRIEND_STATE_SELF:
		t.Fatalf("player = %v, friend %v", prof.GetPlayer(), prof.GetFriend())
	case len(prof.GetHistory()) != 1 || prof.GetHistory()[0].GetFormat() != arenav1.Format_FORMAT_QUICK_BUILD:
		t.Fatalf("history = %v", prof.GetHistory())
	case len(prof.GetBest()) != 1 || prof.GetBest()[0].GetSubmissionId() != sub.GetId() || prof.GetBest()[0].GetScenarioTitle() == "":
		t.Fatalf("best = %v", prof.GetBest())
	case len(prof.GetDays()) != 1 || prof.GetStreak().GetCurrent() != 1 || prof.GetJoined() == nil:
		t.Fatalf("days = %v streak %v joined %v", prof.GetDays(), prof.GetStreak(), prof.GetJoined())
	}
	// A player who never claimed a handle is found by their ID once they play.
	e.playRated(t, "p2")
	if res, err := e.profile.GetProfile(ctx, as(&arenav1.GetProfileRequest{Handle: "p2"}, "p1")); err != nil || res.Msg.GetProfile().GetPlayer().GetHandle() != "" {
		t.Fatalf("unclaimed profile: %v %v", res, err)
	}
	if _, err := e.profile.GetProfile(ctx, as(&arenav1.GetProfileRequest{Handle: "nobody"}, "p1")); code(err) != connect.CodeNotFound {
		t.Fatalf("unknown handle: %v", err)
	}
}
