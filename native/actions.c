// Left/right subactions keep one logical mapping in Blood for controllers,
// EXT hand interaction and the optional Meta aim-pinch fallback.
#include "host.h"

static const char *const side_path[]={"/user/hand/left","/user/hand/right"};
static const char *const name[ACTIONS]={"aim","grip","fire","grab","move","use","pause","cycle","haptic"};
static const char *const label[ACTIONS]={"Aim","Hold","Fire or select","Grab or reload","Move or turn",
    "Reload or focus","Pause","Change weapon","Feedback"};
static const XrActionType type[ACTIONS]={
    XR_ACTION_TYPE_POSE_INPUT,XR_ACTION_TYPE_POSE_INPUT,XR_ACTION_TYPE_FLOAT_INPUT,XR_ACTION_TYPE_FLOAT_INPUT,
    XR_ACTION_TYPE_VECTOR2F_INPUT,XR_ACTION_TYPE_BOOLEAN_INPUT,XR_ACTION_TYPE_BOOLEAN_INPUT,
    XR_ACTION_TYPE_BOOLEAN_INPUT,XR_ACTION_TYPE_VIBRATION_OUTPUT
};
enum { SIMPLE,TOUCH,HAND };
static bool bind_profile(Host *x,const char *profile,int kind) {
    Input *input=&x->input;
    XrPath path;
    TRY(xrStringToPath(x->instance,profile,&path));
    XrActionSuggestedBinding binds[ACTIONS*2];
    unsigned count=0;
    for (unsigned i=0;i<2;i++) {
        const char *suffix[ACTIONS]={[AIM]="/input/aim/pose",[GRIP]="/input/grip/pose"};
        if (kind==HAND) {
            suffix[TRIGGER]="/input/aim_activate_ext/value";
            suffix[SQUEEZE]="/input/grasp_ext/value";
        } else {
            suffix[PULSE]="/output/haptic";
            if (kind==SIMPLE) {
                suffix[TRIGGER]="/input/select/click";
                suffix[SECONDARY]="/input/menu/click";
            } else {
                suffix[STICK]="/input/thumbstick";
                suffix[TRIGGER]="/input/trigger/value";
                suffix[SQUEEZE]="/input/squeeze/value";
                suffix[STICK_PRESS]="/input/thumbstick/click";
                suffix[PRIMARY]=i?"/input/a/click":"/input/x/click";
                suffix[SECONDARY]=i?"/input/b/click":"/input/y/click";
            }
        }
        for (unsigned j=0;j<ACTIONS;j++) {
            if (!suffix[j]) continue;
            char binding[XR_MAX_PATH_LENGTH];
            snprintf(binding,sizeof binding,"%s%s",side_path[i],suffix[j]);
            XrPath component;
            TRY(xrStringToPath(x->instance,binding,&component));
            binds[count++]=(XrActionSuggestedBinding){input->action[j],component};
        }
    }
    XrInteractionProfileSuggestedBinding info={XR_TYPE_INTERACTION_PROFILE_SUGGESTED_BINDING};
    info.interactionProfile=path;
    info.countSuggestedBindings=count;
    info.suggestedBindings=binds;
    XrResult result=xrSuggestInteractionProfileBindings(x->instance,&info);
    if (XR_FAILED(result)) {
        LOG("Interaction profile %s unavailable (%d)",profile,result);
        return false;
    }
    if (kind==HAND) input->hand_profile=path;
    return true;
}

static void hand_tracking(Host *x) {
    if (!x->fb_hands || XR_FAILED(PROC(CreateHandTrackerEXT)) ||
        XR_FAILED(PROC(DestroyHandTrackerEXT)) || XR_FAILED(PROC(LocateHandJointsEXT))) return;
    XrSystemHandTrackingPropertiesEXT support={XR_TYPE_SYSTEM_HAND_TRACKING_PROPERTIES_EXT};
    XrSystemProperties info={XR_TYPE_SYSTEM_PROPERTIES,&support};
    if (XR_FAILED(xrGetSystemProperties(x->instance,x->system,&info)) || !support.supportsHandTracking) return;
    for (int i=0;i<2;i++) {
        XrHandTrackerCreateInfoEXT create={XR_TYPE_HAND_TRACKER_CREATE_INFO_EXT};
        create.hand=i?XR_HAND_RIGHT_EXT:XR_HAND_LEFT_EXT;
        create.handJointSet=XR_HAND_JOINT_SET_DEFAULT_EXT;
        XrResult r=x->CreateHandTrackerEXT(x->session,&create,&x->input.tracker[i]);
        if (XR_FAILED(r)) x->input.tracker[i]=XR_NULL_HANDLE;
    }
}

bool setup_inputs(Host *x) {
    Input *input=&x->input;
    XrActionSetCreateInfo set={XR_TYPE_ACTION_SET_CREATE_INFO};
    strcpy(set.actionSetName,"veinshot");
    strcpy(set.localizedActionSetName,"Veinshot");
    TRY(xrCreateActionSet(x->instance,&set,&input->set));
    for (int i=0;i<2;i++) {
        TRY(xrStringToPath(x->instance,side_path[i],&input->side[i]));
    }
    for (unsigned j=0;j<ACTIONS;j++) {
        XrActionCreateInfo action={XR_TYPE_ACTION_CREATE_INFO};
        strcpy(action.actionName,name[j]);
        strcpy(action.localizedActionName,label[j]);
        action.countSubactionPaths=2;
        action.subactionPaths=input->side;
        action.actionType=type[j];
        TRY(xrCreateAction(input->set,&action,&input->action[j]));
    }
    bool ok=bind_profile(x,"/interaction_profiles/khr/simple_controller",SIMPLE);
    ok|=bind_profile(x,"/interaction_profiles/oculus/touch_controller",TOUCH);
    if (x->plus) ok|=bind_profile(x,"/interaction_profiles/meta/touch_controller_plus",TOUCH);
    if (x->hand_actions) ok|=bind_profile(x,"/interaction_profiles/ext/hand_interaction_ext",HAND);
    if (!ok) return false;
    XrSessionActionSetsAttachInfo attach={XR_TYPE_SESSION_ACTION_SETS_ATTACH_INFO};
    attach.countActionSets=1;
    attach.actionSets=&input->set;
    TRY(xrAttachSessionActionSets(x->session,&attach));
    for (int i=0;i<2;i++) {
        XrActionSpaceCreateInfo space={XR_TYPE_ACTION_SPACE_CREATE_INFO};
        space.poseInActionSpace=identity();
        space.subactionPath=input->side[i];
        space.action=input->action[AIM];
        TRY(xrCreateActionSpace(x->session,&space,&input->aim[i]));
        space.action=input->action[GRIP];
        TRY(xrCreateActionSpace(x->session,&space,&input->grip[i]));
    }
    hand_tracking(x);
    return true;
}

void input_profiles(Host *x) {
    for (int i=0;i<2;i++) {
        XrInteractionProfileState state={XR_TYPE_INTERACTION_PROFILE_STATE};
        if (XR_SUCCEEDED(xrGetCurrentInteractionProfile(x->session,x->input.side[i],&state)))
            x->input.profile[i]=state.interactionProfile;
    }
}

static bool locate(Host *x,XrActionStateGetInfo *get,XrSpace space,XrTime time,float *dst) {
    XrActionStatePose state={XR_TYPE_ACTION_STATE_POSE};
    if (XR_FAILED(xrGetActionStatePose(x->session,get,&state)) || !state.isActive) return false;
    XrSpaceLocation loc={XR_TYPE_SPACE_LOCATION};
    if (XR_FAILED(xrLocateSpace(space,x->base,time,&loc)) || !tracked(loc.locationFlags)) return false;
    pose(dst,&loc.pose);
    return true;
}

// On a Quest without EXT_hand_interaction, FB reports an aim pose alongside
// joint locations. Keep only aim, palm and pinch, never store a hand skeleton.
static void fb_pinch(Host *x,int i,XrTime time,float *h) {
    if (!x->input.tracker[i]) return;
    XrHandJointsLocateInfoEXT info={XR_TYPE_HAND_JOINTS_LOCATE_INFO_EXT};
    info.baseSpace=x->base;
    info.time=time;
    XrHandJointLocationEXT joints[XR_HAND_JOINT_COUNT_EXT]={0};
    XrHandTrackingAimStateFB aim={XR_TYPE_HAND_TRACKING_AIM_STATE_FB};
    XrHandJointLocationsEXT locations={XR_TYPE_HAND_JOINT_LOCATIONS_EXT,&aim};
    locations.jointCount=XR_HAND_JOINT_COUNT_EXT;
    locations.jointLocations=joints;
    if (XR_FAILED(x->LocateHandJointsEXT(x->input.tracker[i],&info,&locations)) || !locations.isActive ||
        !(aim.status&XR_HAND_TRACKING_AIM_VALID_BIT_FB) ||
        (aim.status&XR_HAND_TRACKING_AIM_SYSTEM_GESTURE_BIT_FB)) return;
    pose(h+BXR_HAND_AIM,&aim.aimPose);
    h[BXR_HAND_TRACKED]=BXR_TRACKED_AIM;
    if (tracked(joints[XR_HAND_JOINT_PALM_EXT].locationFlags)) {
        pose(h+BXR_HAND_GRIP,&joints[XR_HAND_JOINT_PALM_EXT].pose);
        h[BXR_HAND_TRACKED]=BXR_TRACKED_AIM|BXR_TRACKED_GRIP;
    }
    h[BXR_HAND_KIND]=BXR_HAND_TRACKED_HAND;
    h[BXR_HAND_TRIGGER]=aim.pinchStrengthIndex;
    h[BXR_HAND_SQUEEZE]=aim.pinchStrengthMiddle;
}

void read_hands(Host *x,XrTime time) {
    if (!x->focus) return;
    Input *input=&x->input;
    XrActiveActionSet active={input->set,XR_NULL_PATH};
    XrActionsSyncInfo sync={XR_TYPE_ACTIONS_SYNC_INFO};
    sync.countActiveActionSets=1;
    sync.activeActionSets=&active;
    if (xrSyncActions(x->session,&sync)!=XR_SUCCESS) return;
    for (int i=0;i<2;i++) {
        XrActionStateGetInfo get={XR_TYPE_ACTION_STATE_GET_INFO};
        get.subactionPath=input->side[i];
        float *h=x->game.in+BXR_IN_HANDS+i*BXR_HAND_STRIDE;
        get.action=input->action[AIM];
        if (!locate(x,&get,input->aim[i],time,h+BXR_HAND_AIM)) {
            fb_pinch(x,i,time,h);
            continue;
        }
        bool bare=input->hand_profile && input->profile[i]==input->hand_profile;
        h[BXR_HAND_KIND]=bare?BXR_HAND_TRACKED_HAND:BXR_HAND_CONTROLLER;
        h[BXR_HAND_TRACKED]=BXR_TRACKED_AIM;
        get.action=input->action[GRIP];
        if (locate(x,&get,input->grip[i],time,h+BXR_HAND_GRIP)) h[BXR_HAND_TRACKED]=BXR_TRACKED_AIM|BXR_TRACKED_GRIP;
        for (int j=0;j<2;j++) {
            XrActionStateFloat value={XR_TYPE_ACTION_STATE_FLOAT};
            get.action=input->action[j?SQUEEZE:TRIGGER];
            if (XR_SUCCEEDED(xrGetActionStateFloat(x->session,&get,&value)) && value.isActive)
                h[j?BXR_HAND_SQUEEZE:BXR_HAND_TRIGGER]=value.currentState;
        }
        XrActionStateVector2f stick={XR_TYPE_ACTION_STATE_VECTOR2F};
        get.action=input->action[STICK];
        if (XR_SUCCEEDED(xrGetActionStateVector2f(x->session,&get,&stick)) && stick.isActive) {
            h[BXR_HAND_STICK_X]=stick.currentState.x;
            // Blood XR uses the WebXR gamepad convention, with forward negative.
            h[BXR_HAND_STICK_Y]=-stick.currentState.y;
        }
        const unsigned mask[]={BXR_BTN_PRIMARY,BXR_BTN_SECONDARY,BXR_BTN_STICK};
        uint32_t buttons=0;
        for (unsigned k=0;k<COUNT(mask);k++) {
            get.action=input->action[PRIMARY+k];
            XrActionStateBoolean pressed={XR_TYPE_ACTION_STATE_BOOLEAN};
            if (XR_SUCCEEDED(xrGetActionStateBoolean(x->session,&get,&pressed)) && pressed.isActive && pressed.currentState)
                buttons|=mask[k];
        }
        h[BXR_HAND_BUTTONS]=(float)buttons;
    }
}

void pulse(Host *x) {
    if (!x->focus) return;
    Engine *g=&x->game;
    for (uint32_t n=0;n<g->out[BXR_OUT_EVENTS];n++) {
        const uint32_t *e=g->events+n*BXR_EVENT_STRIDE;
        if (e[0]!=BXR_EVENT_HAPTIC || e[1]>=2 ||
            g->in[BXR_IN_HANDS+e[1]*BXR_HAND_STRIDE+BXR_HAND_KIND]!=BXR_HAND_CONTROLLER) continue;
        XrHapticActionInfo action={XR_TYPE_HAPTIC_ACTION_INFO};
        action.action=x->input.action[PULSE];
        action.subactionPath=x->input.side[e[1]];
        XrHapticVibration vibration={XR_TYPE_HAPTIC_VIBRATION};
        vibration.amplitude=fminf(1,fmaxf(0,as_float(e[2])));
        vibration.duration=(XrDuration)(as_float(e[3])*1000000);
        vibration.frequency=XR_FREQUENCY_UNSPECIFIED;
        xrApplyHapticFeedback(x->session,&action,(const XrHapticBaseHeader *)&vibration);
    }
}

void close_inputs(Host *x) {
    for (unsigned i=0;i<2;i++) {
        if (x->input.tracker[i]) x->DestroyHandTrackerEXT(x->input.tracker[i]);
        if (x->input.aim[i]) xrDestroySpace(x->input.aim[i]);
        if (x->input.grip[i]) xrDestroySpace(x->input.grip[i]);
    }
    if (x->input.set) xrDestroyActionSet(x->input.set);
}
