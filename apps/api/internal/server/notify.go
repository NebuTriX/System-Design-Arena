package server

import (
	"context"
	"errors"
	"net/url"
	"strings"

	"connectrpc.com/connect"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/notify"
	"arena/apps/api/pkg/store"
)

var _ arenav1connect.NotificationServiceHandler = (*Server)(nil)

// maxAddress caps a push token or endpoint; real ones are a few hundred bytes.
const maxAddress = 2048

func (s *Server) RegisterDevice(ctx context.Context, req *connect.Request[arenav1.RegisterDeviceRequest]) (*connect.Response[arenav1.RegisterDeviceResponse], error) {
	d := store.Device{PlayerID: playerOf(req.Header()), Kind: req.Msg.GetKind()}
	switch d.Kind {
	case arenav1.DeviceKind_DEVICE_KIND_EXPO:
		d.Address = req.Msg.GetExpoToken()
		if !strings.HasPrefix(d.Address, "ExponentPushToken[") && !strings.HasPrefix(d.Address, "ExpoPushToken[") {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("not an Expo push token"))
		}
	case arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH:
		if s.WebPushKey == "" {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("this server cannot send web push"))
		}
		w := req.Msg.GetWeb()
		u, err := url.Parse(w.GetEndpoint())
		if err != nil || u.Scheme != "https" || u.Host == "" || w.GetP256Dh() == "" || w.GetAuth() == "" {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("not a push subscription"))
		}
		d.Address, d.P256dh, d.Auth = w.GetEndpoint(), w.GetP256Dh(), w.GetAuth()
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unknown device kind"))
	}
	if len(d.Address) > maxAddress {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("device address too long"))
	}
	if err := s.Store.SaveDevice(ctx, d); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.RegisterDeviceResponse{}), nil
}

func (s *Server) UnregisterDevice(ctx context.Context, req *connect.Request[arenav1.UnregisterDeviceRequest]) (*connect.Response[arenav1.UnregisterDeviceResponse], error) {
	if err := s.Store.DeleteDevice(ctx, playerOf(req.Header()), req.Msg.GetAddress()); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.UnregisterDeviceResponse{}), nil
}

func (s *Server) notificationSettings(ctx context.Context, player string) ([]*arenav1.NotificationSetting, error) {
	off, err := s.Store.NotificationsOff(ctx, player)
	if err != nil {
		return nil, err
	}
	out := make([]*arenav1.NotificationSetting, 0, len(notify.Kinds))
	for _, k := range notify.Kinds {
		out = append(out, &arenav1.NotificationSetting{Kind: k, Enabled: !off[k]})
	}
	return out, nil
}

func (s *Server) GetNotificationSettings(ctx context.Context, req *connect.Request[arenav1.GetNotificationSettingsRequest]) (*connect.Response[arenav1.GetNotificationSettingsResponse], error) {
	player := playerOf(req.Header())
	settings, err := s.notificationSettings(ctx, player)
	if err != nil {
		return nil, s.internal(err)
	}
	devices, err := s.Store.Devices(ctx, player)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.GetNotificationSettingsResponse{
		Settings: settings, Devices: int32(len(devices)), WebPushKey: s.WebPushKey,
	}), nil
}

func (s *Server) UpdateNotificationSetting(ctx context.Context, req *connect.Request[arenav1.UpdateNotificationSettingRequest]) (*connect.Response[arenav1.UpdateNotificationSettingResponse], error) {
	known := false
	for _, k := range notify.Kinds {
		known = known || k == req.Msg.GetKind()
	}
	if !known {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unknown notification kind"))
	}
	player := playerOf(req.Header())
	if err := s.Store.SetNotification(ctx, player, req.Msg.GetKind(), req.Msg.GetEnabled()); err != nil {
		return nil, s.internal(err)
	}
	settings, err := s.notificationSettings(ctx, player)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.UpdateNotificationSettingResponse{Settings: settings}), nil
}
