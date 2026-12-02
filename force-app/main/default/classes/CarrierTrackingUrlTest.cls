@IsTest
private class CarrierTrackingUrlTest {
    @IsTest
    static void buildsKnownCarrierUrls() {
        Assert.areEqual('https://www.dhl.com/track?id=123', CarrierTrackingUrl.forCarrier('DHL', '123'));
        Assert.isNull(CarrierTrackingUrl.forCarrier('ACME', '123'));
    }
}
