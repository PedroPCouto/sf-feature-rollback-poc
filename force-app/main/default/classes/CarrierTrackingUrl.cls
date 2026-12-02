public with sharing class CarrierTrackingUrl {
    public static String forCarrier(String carrier, String trackingNumber) {
        switch on carrier {
            when 'DHL' {
                return 'https://www.dhl.com/track?id=' + trackingNumber;
            }
            when 'UPS' {
                return 'https://www.ups.com/track?tracknum=' + trackingNumber;
            }
            when else {
                return null;
            }
        }
    }
}
