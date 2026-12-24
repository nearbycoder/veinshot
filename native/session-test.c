// Linux integration check for the shipping OpenXR session. Use a simulated
// headset. This deliberately changes focus and never writes player progress.
#include "host.h"
#include <unistd.h>

#define CHECK(expr) do { if (!(expr)) { WARN("Session check %d failed: %s",__LINE__,#expr); return false; } } while (0)

static bool exercise(Host *x) {
    CHECK(host_open(x));
    CHECK(x->sound);
    XrInstanceProperties properties={XR_TYPE_INSTANCE_PROPERTIES};
    TRY(xrGetInstanceProperties(x->instance,&properties));
    LOG("Testing OpenXR runtime %s",properties.runtimeName);
    unsigned submitted=0,tracked_hands=0;
    bool quitting=false;
    for (int attempt=0;attempt<1200;attempt++) {
        CHECK(host_poll(x));
        if (x->exit) break;
        if (!x->running) {
            usleep(5000);
            continue;
        }
        CHECK(host_frame(x));
        if (!x->last || quitting) continue;
        float pcm[2048];
        audio_mix(x->sound,pcm,1024);
        CHECK(x->game.in[BXR_IN_VIEW_COUNT]==2 && x->game.out[BXR_OUT_DRAWS]>0);
        if (x->focus) {
            for (unsigned hand=0;hand<2;hand++) {
                unsigned offset=BXR_IN_HANDS+hand*BXR_HAND_STRIDE;
                if (x->game.in[offset+BXR_HAND_KIND]==BXR_HAND_CONTROLLER &&
                    ((unsigned)x->game.in[offset+BXR_HAND_TRACKED]&BXR_TRACKED_AIM)) tracked_hands|=1u<<hand;
            }
        }
        if (!x->focus && submitted!=12) continue;
        switch (++submitted) {
        case 3:
            CHECK(x->game.status[0]==0);
            engine_action(&x->game,1,0);
            break;
        case 7:
            // A new player in a headset starts in the lesson. Skip it.
            CHECK(x->game.status[0]==1 && x->game.status[64]==1);
            engine_action(&x->game,AGAIN,0);
            break;
        case 12:
            CHECK(x->game.status[0]==1 && x->game.status[64]==0 && x->game.status[12]==3);
            x->resumed=false;
            host_focus(x);
            break;
        case 13:
            CHECK(x->game.status[0]==2 && !x->focus);
            x->resumed=true;
            host_focus(x);
            engine_action(&x->game,4,0);
            break;
        case 21:
            CHECK(x->game.status[0]==1 && x->focus);
            engine_action(&x->game,RECENTER,0);
            break;
        case 31:
            engine_action(&x->game,5,0);
            engine_action(&x->game,2,3);
            break;
        case 48:
            CHECK(x->game.status[0]==1 && x->game.status[1]==3);
            TRY(xrRequestExitSession(x->session));
            quitting=true;
            break;
        }
    }
    CHECK(x->exit && !x->running && submitted==48 && tracked_hands==3);
    LOG("Submitted %u stereo frames, located both controllers, paused, resumed, recentered, opened the daily and exited",submitted);
    return true;
}

int main(void) {
    Host x={.assets="assets",.resumed=true};
    bool ok=exercise(&x);
    host_close(&x);
    return ok?0:1;
}
