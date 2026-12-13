package io.github.alessandrosangalli.leitorrusso;

import android.accounts.Account;
import android.app.Activity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/**
 * Renews a previously granted Google OAuth access token directly via Play Services'
 * AuthorizationClient, bypassing Credential Manager so no sign-in bottom sheet appears.
 */
@CapacitorPlugin(name = "SilentAuth")
public class SilentAuthPlugin extends Plugin {

    @PluginMethod
    public void authorize(PluginCall call) {
        String scope = call.getString("scope");
        if (scope == null || scope.isEmpty()) {
            call.reject("scope is required");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        AuthorizationRequest.Builder builder = AuthorizationRequest.builder().setRequestedScopes(
            Collections.singletonList(new Scope(scope))
        );
        String email = call.getString("email");
        if (email != null && !email.isEmpty()) {
            builder.setAccount(new Account(email, "com.google"));
        }

        Identity.getAuthorizationClient(activity)
            .authorize(builder.build())
            .addOnSuccessListener((result) -> {
                if (result.hasResolution()) {
                    call.reject("Authorization requires user interaction", "RESOLUTION_REQUIRED");
                    return;
                }
                String token = result.getAccessToken();
                if (token == null || token.isEmpty()) {
                    call.reject("No access token returned");
                    return;
                }
                JSObject out = new JSObject();
                out.put("accessToken", token);
                call.resolve(out);
            })
            .addOnFailureListener((e) -> call.reject("Silent authorization failed: " + e.getMessage(), e));
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) {
            call.resolve();
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        Identity.getAuthorizationClient(activity)
            .clearToken(ClearTokenRequest.builder().setToken(token).build())
            .addOnSuccessListener((unused) -> call.resolve())
            .addOnFailureListener((e) -> call.resolve());
    }
}
