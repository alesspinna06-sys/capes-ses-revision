package fr.capes.ses.mobile;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PodcastAudioPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
